-- Alpha Universal Sneakers — v1.6.0 Wave 4 Additive Schema (014_v160_tax_mode_and_vault_policies.sql)
-- Expand-and-contract safe: zero destructive drops, preserves existing checkout & fee defaults.
-- Note: ops.fee_configurations.tax_mode & service_charge_taxable already exist (001_init.sql).
--       Guards below ensure defaults exist identically on any drifted environment.

-- 1. Idempotent safety guards on ops.fee_configurations (FR-add-14)
ALTER TABLE ops.fee_configurations
  ADD COLUMN IF NOT EXISTS tax_mode TEXT NOT NULL DEFAULT 'exclusive',
  ADD COLUMN IF NOT EXISTS service_charge_taxable BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Seed ops.platform_settings defaults for Wave 4 Governance, Tax Rules & PII Vault policies
-- Least-privilege grants already exist from 011_v160_products_returns_settings.sql:
--   aus_ops_db_role: SELECT, INSERT, UPDATE
--   aus_customer_db_role: SELECT
--   aus_analytics_ro_role: NO access (strictly PII/governance-free)
INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
VALUES
  (
    'staff_access_rules',
    '{"requireTotpForNewStaff":false,"inviteExpiryHours":24,"idleTimeoutMinutes":30,"allowManagerSuspendOrdinary":true,"allowManagerResetTotp":true}'::jsonb,
    NULL,
    NOW()
  ),
  (
    'admin_access_policies',
    '{"developerIdleTimeoutMinutes":15,"requireTypedConfirmForRoleChange":true,"blockSelfSuspension":true,"blockSelfRoleStrip":true,"sessionRevokeOnTotpReset":true}'::jsonb,
    NULL,
    NOW()
  ),
  (
    'tax_rules_reference',
    '{"statutoryPpnPercent":11,"referenceLaw":"UU HPP (Indonesia VAT)","exclusiveFormula":"tax = round(taxableBase * rate / 100)","inclusiveFormula":"tax = round(taxableBase - taxableBase / (1 + rate / 100))","appliesTo":"New checkouts only; historical orders keep snapshotted amounts."}'::jsonb,
    NULL,
    NOW()
  ),
  (
    'vault_policies',
    '{"dormancyThresholdDays":30,"breakGlassTtlMinutes":15,"maxBreakGlassDurationMinutes":240,"requireTripleConfirm":true,"exportIncludesRawPii":false,"httpMutationPolicy":"405 Method Not Allowed"}'::jsonb,
    NULL,
    NOW()
  )
ON CONFLICT (key) DO NOTHING;
