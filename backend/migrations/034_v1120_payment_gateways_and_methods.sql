-- Alpha Universal Sneakers — v1.12.0 Wave 8 Additive Migration
-- 034_v1120_payment_gateways_and_methods.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, strict least-privilege grants.
-- Seeds D1A 4 providers with unique priorities (#1, #2, #3, #10), D2A 4 active groups / 12 active
-- Checkout sub-channels (+ 8 inactive mockup channels), manual bank accounts, default settlement
-- rule, and empty webhook event ledger. Encrypted credential columns remain NULL until Wave 9.

CREATE TABLE IF NOT EXISTS commerce.payment_gateways (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL CHECK (code ~ '^[a-z0-9_]{2,40}$'),
  display_name TEXT NOT NULL,
  provider_type TEXT NOT NULL CHECK (provider_type IN ('api', 'manual')),
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive')),
  api_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  priority INTEGER UNIQUE NOT NULL CHECK (priority >= 1 AND priority <= 999),
  provider_host TEXT NULL,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  unpublished_changes_json JSONB NULL,
  api_key_enc TEXT NULL,
  api_key_last4 TEXT NULL,
  client_key_enc TEXT NULL,
  client_key_last4 TEXT NULL,
  webhook_secret_enc TEXT NULL,
  webhook_secret_last4 TEXT NULL,
  last_test_status TEXT NULL,
  last_test_latency_ms INTEGER NULL,
  last_test_at TIMESTAMPTZ NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ NULL,
  approved_by_staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.payment_channels (
  id TEXT PRIMARY KEY,
  group_code TEXT NOT NULL CHECK (
    group_code IN ('bank_transfer', 'qris', 'ewallet', 'card', 'paylater', 'retail', 'manual_bank')
  ),
  group_label TEXT NOT NULL,
  channel_code TEXT UNIQUE NOT NULL CHECK (channel_code ~ '^[a-z0-9_]{2,40}$'),
  label TEXT NOT NULL,
  description TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  min_order_idr BIGINT NOT NULL DEFAULT 0 CHECK (min_order_idr >= 0),
  max_order_idr BIGINT NULL CHECK (max_order_idr IS NULL OR max_order_idr >= 0),
  sort_order INTEGER NOT NULL DEFAULT 100,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_payment_channels_order_bounds CHECK (
    max_order_idr IS NULL OR max_order_idr >= min_order_idr
  )
);

CREATE TABLE IF NOT EXISTS commerce.gateway_channel_mappings (
  gateway_id TEXT NOT NULL REFERENCES commerce.payment_gateways(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES commerce.payment_channels(id) ON DELETE CASCADE,
  PRIMARY KEY (gateway_id, channel_id),
  provider_channel_code TEXT NULL,
  fee_percent NUMERIC(5,3) NOT NULL DEFAULT 0 CHECK (fee_percent >= 0 AND fee_percent <= 100),
  fee_flat_idr INTEGER NOT NULL DEFAULT 0 CHECK (fee_flat_idr >= 0),
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  priority_override INTEGER NULL CHECK (priority_override IS NULL OR (priority_override >= 1 AND priority_override <= 999)),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.payment_manual_accounts (
  id TEXT PRIMARY KEY,
  gateway_id TEXT NOT NULL REFERENCES commerce.payment_gateways(id) ON DELETE CASCADE,
  bank_name TEXT NOT NULL,
  account_holder TEXT NOT NULL,
  account_number TEXT NOT NULL,
  sla_minutes_min INTEGER NOT NULL DEFAULT 10 CHECK (sla_minutes_min >= 0),
  sla_minutes_max INTEGER NOT NULL DEFAULT 20 CHECK (sla_minutes_max >= sla_minutes_min),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.payment_webhook_events (
  id TEXT PRIMARY KEY,
  provider_code TEXT NOT NULL,
  event_dedup_key TEXT NOT NULL,
  event_type TEXT NOT NULL,
  order_code TEXT NULL,
  signature_valid BOOLEAN NULL,
  http_status INTEGER NULL,
  latency_ms INTEGER NULL,
  processing_status TEXT NOT NULL,
  redacted_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider_code, event_dedup_key)
);

CREATE TABLE IF NOT EXISTS commerce.payment_settlement_rules (
  id TEXT PRIMARY KEY,
  base_currency TEXT NOT NULL DEFAULT 'IDR',
  settlement_cycle_days INTEGER NOT NULL DEFAULT 1 CHECK (settlement_cycle_days >= 0),
  settlement_label TEXT NOT NULL DEFAULT 'T+1 Daily Auto-Disbursal',
  cutoff_hour_wib INTEGER NOT NULL DEFAULT 23 CHECK (cutoff_hour_wib BETWEEN 0 AND 23),
  fee_bearer TEXT NOT NULL DEFAULT 'merchant',
  updated_by_staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_gateways_active_priority
  ON commerce.payment_gateways (priority ASC)
  WHERE deleted_at IS NULL AND is_active = TRUE AND status = 'active';

CREATE INDEX IF NOT EXISTS idx_payment_channels_active_group
  ON commerce.payment_channels (group_code, sort_order ASC)
  WHERE deleted_at IS NULL AND is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_received
  ON commerce.payment_webhook_events (received_at DESC);

-- D1A Seed: 4 payment providers with UNIQUE priorities (#1, #2, #3, #10).
-- External API defaults OFF (api_enabled = FALSE); encrypted credentials remain NULL until Wave 9.
INSERT INTO commerce.payment_gateways (
  id, code, display_name, provider_type, status, api_enabled, priority, provider_host,
  config_json, is_active, approved_at
) VALUES
  (
    'pgw_midtrans', 'midtrans', 'Midtrans', 'api', 'active', FALSE, 1, 'https://api.midtrans.com',
    '{"description":"Primary gateway for Virtual Accounts, QRIS, E-Wallets, and Credit Cards.","webhookPath":"/api/webhooks/payments/midtrans"}'::jsonb,
    TRUE, NOW()
  ),
  (
    'pgw_xendit', 'xendit', 'Xendit', 'api', 'active', FALSE, 2, 'https://api.xendit.co',
    '{"description":"Secondary failover gateway for Virtual Accounts, E-Wallets, retail outlets, and PayLater.","webhookPath":"/api/webhooks/payments/xendit"}'::jsonb,
    TRUE, NOW()
  ),
  (
    'pgw_manual_bank', 'manual_bank', 'Direct Bank Transfer', 'manual', 'active', FALSE, 3, NULL,
    '{"description":"Manual offline transfer with proof of payment upload reviewed by finance team.","receiptUploadEnabled":true}'::jsonb,
    TRUE, NOW()
  ),
  (
    'pgw_doku', 'doku', 'DOKU', 'api', 'inactive', FALSE, 10, 'https://api.doku.com',
    '{"description":"Backup payment gateway. Currently disabled until setup is completed.","webhookPath":"/api/webhooks/payments/doku"}'::jsonb,
    FALSE, NULL
  )
ON CONFLICT (code) DO NOTHING;

-- Sample masked-ready manual bank transfer accounts (display values masked in overview API).
INSERT INTO commerce.payment_manual_accounts (
  id, gateway_id, bank_name, account_holder, account_number, sla_minutes_min, sla_minutes_max, is_active
) VALUES
  ('pma_bca_01', 'pgw_manual_bank', 'Bank Central Asia (BCA)', 'PT Alpha Universal Sneakers', '7020948812', 10, 20, TRUE),
  ('pma_mandiri_01', 'pgw_manual_bank', 'Bank Mandiri', 'PT Alpha Universal Sneakers', '124001094518', 10, 20, TRUE)
ON CONFLICT (id) DO NOTHING;

-- D2A Seed: 4 active groups / 12 active Checkout sub-channels + 8 inactive extra channels.
-- Active channel_code values match CartCheckoutPages.tsx and commerce.orders.payment_channel.
INSERT INTO commerce.payment_channels (
  id, group_code, group_label, channel_code, label, description, is_active, min_order_idr, max_order_idr, sort_order
) VALUES
  -- Active Group 1: Bank Transfer / Virtual Account (5)
  ('pch_va_bca', 'bank_transfer', 'Bank Transfer / Virtual Account', 'va_bca', 'BCA', 'BCA Virtual Account auto-verification', TRUE, 10000, 500000000, 10),
  ('pch_va_bni', 'bank_transfer', 'Bank Transfer / Virtual Account', 'va_bni', 'BNI', 'BNI Virtual Account auto-verification', TRUE, 10000, 500000000, 11),
  ('pch_va_bri', 'bank_transfer', 'Bank Transfer / Virtual Account', 'va_bri', 'BRI', 'BRI Virtual Account auto-verification', TRUE, 10000, 500000000, 12),
  ('pch_va_mandiri', 'bank_transfer', 'Bank Transfer / Virtual Account', 'va_mandiri', 'Mandiri', 'Mandiri Bill / Virtual Account', TRUE, 10000, 500000000, 13),
  ('pch_va_permata', 'bank_transfer', 'Bank Transfer / Virtual Account', 'va_permata', 'Permata', 'Permata Virtual Account auto-verification', TRUE, 10000, 500000000, 14),
  -- Active Group 2: QRIS (1)
  ('pch_qris', 'qris', 'QRIS', 'qris', 'QRIS', 'Instant QR code from any supported banking or e-wallet app', TRUE, 1000, 10000000, 20),
  -- Active Group 3: E-Wallet (3)
  ('pch_gopay', 'ewallet', 'E-Wallet', 'gopay', 'GoPay', 'Instant approval via GoPay', TRUE, 1000, 20000000, 30),
  ('pch_ovo', 'ewallet', 'E-Wallet', 'ovo', 'OVO', 'Instant approval via OVO', TRUE, 1000, 20000000, 31),
  ('pch_dana', 'ewallet', 'E-Wallet', 'dana', 'DANA', 'Instant approval via DANA', TRUE, 1000, 20000000, 32),
  -- Active Group 4: Credit / Debit Card (3)
  ('pch_visa', 'card', 'Credit / Debit Card', 'visa', 'Visa', 'Tokenized Visa credit or debit card', TRUE, 10000, 500000000, 40),
  ('pch_mastercard', 'card', 'Credit / Debit Card', 'mastercard', 'Mastercard', 'Tokenized Mastercard credit or debit card', TRUE, 10000, 500000000, 41),
  ('pch_jcb', 'card', 'Credit / Debit Card', 'jcb', 'JCB', 'Tokenized JCB credit or debit card', TRUE, 10000, 500000000, 42),
  -- Inactive extra channels (hidden from Checkout until activated)
  ('pch_shopeepay', 'ewallet', 'E-Wallet', 'shopeepay', 'ShopeePay', 'ShopeePay instant e-wallet', FALSE, 1000, 20000000, 33),
  ('pch_linkaja', 'ewallet', 'E-Wallet', 'linkaja', 'LinkAja', 'LinkAja e-wallet', FALSE, 1000, 20000000, 34),
  ('pch_kredivo', 'paylater', 'PayLater', 'kredivo', 'Kredivo', 'Buy now pay later installment via Kredivo', FALSE, 50000, 30000000, 50),
  ('pch_akulaku', 'paylater', 'PayLater', 'akulaku', 'Akulaku', 'Buy now pay later installment via Akulaku', FALSE, 50000, 25000000, 51),
  ('pch_alfamart', 'retail', 'Retail Outlets', 'alfamart', 'Alfamart', 'Over-the-counter payment at Alfamart', FALSE, 10000, 5000000, 60),
  ('pch_indomaret', 'retail', 'Retail Outlets', 'indomaret', 'Indomaret', 'Over-the-counter payment at Indomaret', FALSE, 10000, 5000000, 61),
  ('pch_direct_bca', 'manual_bank', 'Direct Bank Transfer', 'direct_bca_manual', 'BCA Direct Transfer', 'Manual offline transfer to BCA corporate account', FALSE, 10000, 500000000, 70),
  ('pch_direct_mandiri', 'manual_bank', 'Direct Bank Transfer', 'direct_mandiri_manual', 'Mandiri Direct Transfer', 'Manual offline transfer to Mandiri corporate account', FALSE, 10000, 500000000, 71)
ON CONFLICT (channel_code) DO NOTHING;

-- Gateway-to-channel mappings (overlapping active channels deduplicate to lowest-priority gateway on Checkout).
INSERT INTO commerce.gateway_channel_mappings (
  gateway_id, channel_id, provider_channel_code, fee_percent, fee_flat_idr, is_enabled
) VALUES
  -- Midtrans (#1 Primary)
  ('pgw_midtrans', 'pch_va_bca', 'bca_va', 0.000, 4000, TRUE),
  ('pgw_midtrans', 'pch_va_bni', 'bni_va', 0.000, 4000, TRUE),
  ('pgw_midtrans', 'pch_va_bri', 'bri_va', 0.000, 4000, TRUE),
  ('pgw_midtrans', 'pch_va_mandiri', 'echannel', 0.000, 4000, TRUE),
  ('pgw_midtrans', 'pch_va_permata', 'permata_va', 0.000, 4000, TRUE),
  ('pgw_midtrans', 'pch_qris', 'qris', 0.700, 0, TRUE),
  ('pgw_midtrans', 'pch_gopay', 'gopay', 2.000, 0, TRUE),
  ('pgw_midtrans', 'pch_ovo', 'ovo', 1.500, 0, TRUE),
  ('pgw_midtrans', 'pch_dana', 'dana', 1.500, 0, TRUE),
  ('pgw_midtrans', 'pch_visa', 'credit_card', 2.900, 2000, TRUE),
  ('pgw_midtrans', 'pch_mastercard', 'credit_card', 2.900, 2000, TRUE),
  ('pgw_midtrans', 'pch_jcb', 'credit_card', 2.900, 2000, TRUE),
  ('pgw_midtrans', 'pch_shopeepay', 'shopeepay', 2.000, 0, FALSE),
  ('pgw_midtrans', 'pch_linkaja', 'linkaja', 1.500, 0, FALSE),
  -- Xendit (#2 Failover)
  ('pgw_xendit', 'pch_va_bca', 'BCA', 0.000, 3800, TRUE),
  ('pgw_xendit', 'pch_va_bni', 'BNI', 0.000, 3800, TRUE),
  ('pgw_xendit', 'pch_va_bri', 'BRI', 0.000, 3800, TRUE),
  ('pgw_xendit', 'pch_va_mandiri', 'MANDIRI', 0.000, 3800, TRUE),
  ('pgw_xendit', 'pch_va_permata', 'PERMATA', 0.000, 3800, TRUE),
  ('pgw_xendit', 'pch_qris', 'QRIS', 0.700, 0, TRUE),
  ('pgw_xendit', 'pch_ovo', 'OVO', 1.500, 0, TRUE),
  ('pgw_xendit', 'pch_dana', 'DANA', 1.500, 0, TRUE),
  ('pgw_xendit', 'pch_shopeepay', 'SHOPEEPAY', 1.500, 0, FALSE),
  ('pgw_xendit', 'pch_kredivo', 'KREDIVO', 2.500, 0, FALSE),
  ('pgw_xendit', 'pch_akulaku', 'AKULAKU', 2.500, 0, FALSE),
  ('pgw_xendit', 'pch_alfamart', 'ALFAMART', 0.000, 2500, FALSE),
  ('pgw_xendit', 'pch_indomaret', 'INDOMARET', 0.000, 2500, FALSE),
  -- Direct Bank Transfer (#3 Manual)
  ('pgw_manual_bank', 'pch_direct_bca', 'DIRECT_BCA', 0.000, 0, FALSE),
  ('pgw_manual_bank', 'pch_direct_mandiri', 'DIRECT_MANDIRI', 0.000, 0, FALSE),
  -- DOKU (#10 Inactive Backup)
  ('pgw_doku', 'pch_va_bca', 'VIRTUAL_ACCOUNT_BCA', 2.800, 2000, FALSE),
  ('pgw_doku', 'pch_va_mandiri', 'VIRTUAL_ACCOUNT_BANK_MANDIRI', 2.800, 2000, FALSE),
  ('pgw_doku', 'pch_qris', 'QRIS', 0.700, 0, FALSE),
  ('pgw_doku', 'pch_visa', 'CREDIT_CARD', 2.800, 2000, FALSE),
  ('pgw_doku', 'pch_mastercard', 'CREDIT_CARD', 2.800, 2000, FALSE),
  ('pgw_doku', 'pch_alfamart', 'ONLINE_TO_OFFLINE_ALFA', 0.000, 2500, FALSE),
  ('pgw_doku', 'pch_indomaret', 'ONLINE_TO_OFFLINE_INDOMARET', 0.000, 2500, FALSE)
ON CONFLICT (gateway_id, channel_id) DO NOTHING;

-- Default Settlement Rules row (editable in Wave 9; read-only drawer in Wave 8).
INSERT INTO commerce.payment_settlement_rules (
  id, base_currency, settlement_cycle_days, settlement_label, cutoff_hour_wib, fee_bearer
) VALUES (
  'psr_default_idr', 'IDR', 1, 'T+1 Daily Auto-Disbursal', 23, 'merchant'
)
ON CONFLICT (id) DO NOTHING;

-- Least-privilege grants:
-- Ops role: SELECT/INSERT/UPDATE only (zero DELETE — soft-delete enforced).
-- Customer role: zero access to secrets, webhook events, settlement rules, or manual accounts;
-- column-level SELECT strictly on non-secret gateway columns + channels + mappings.
-- Analytics RO, Worker, and PUBLIC: zero access.
REVOKE ALL PRIVILEGES ON
  commerce.payment_gateways,
  commerce.payment_channels,
  commerce.gateway_channel_mappings,
  commerce.payment_manual_accounts,
  commerce.payment_webhook_events,
  commerce.payment_settlement_rules
FROM PUBLIC, aus_customer_db_role, aus_analytics_ro_role, aus_worker_db_role;

GRANT SELECT, INSERT, UPDATE ON
  commerce.payment_gateways,
  commerce.payment_channels,
  commerce.gateway_channel_mappings,
  commerce.payment_manual_accounts,
  commerce.payment_webhook_events,
  commerce.payment_settlement_rules
TO aus_ops_db_role;

GRANT SELECT (id, code, display_name, provider_type, status, priority, is_active, deleted_at)
  ON commerce.payment_gateways TO aus_customer_db_role;
GRANT SELECT ON commerce.payment_channels TO aus_customer_db_role;
GRANT SELECT ON commerce.gateway_channel_mappings TO aus_customer_db_role;
