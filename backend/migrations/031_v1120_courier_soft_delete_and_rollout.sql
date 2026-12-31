-- Alpha Universal Sneakers — v1.12.0 Wave 5 Additive Migration
-- 031_v1120_courier_soft_delete_and_rollout.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, preserves least-privilege grants.
-- Adds soft-delete (deleted_at), rollout status (pending_approval -> live -> paused),
-- E1 live-edit staging (unpublished_changes_json), and approval metadata on commerce.couriers.

ALTER TABLE commerce.couriers
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS storefront_status TEXT NOT NULL DEFAULT 'pending_approval',
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS unpublished_changes_json JSONB NULL,
  ADD COLUMN IF NOT EXISTS approved_by_staff_id TEXT NULL
    REFERENCES auth_staff.staff_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_couriers_storefront_status'
  ) THEN
    ALTER TABLE commerce.couriers
      ADD CONSTRAINT chk_couriers_storefront_status
      CHECK (storefront_status IN ('pending_approval', 'live', 'paused'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_couriers_checkout_live
  ON commerce.couriers (storefront_status, is_active)
  WHERE deleted_at IS NULL;

-- Idempotent backfill: existing active non-deleted couriers remain live for Customer Checkout.
-- Newly created/restored couriers explicitly enter pending_approval with approved_at = NULL.
UPDATE commerce.couriers
SET storefront_status = 'live',
    approved_at = COALESCE(approved_at, NOW())
WHERE deleted_at IS NULL
  AND is_active = TRUE
  AND storefront_status = 'pending_approval'
  AND approved_at IS NULL;

-- Fresh-DB compatibility for immutable backend/seeds/seed.ts (runs after migrations in CI):
-- promotes only the 4 canonical seeded courier IDs on initial INSERT, never API-created rows
-- (which use random crr_* IDs) and never restores (which are UPDATEs).
CREATE OR REPLACE FUNCTION commerce.promote_seeded_couriers_live()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id IN (
    'crr_jne_K4mP9xLqR2vN7wTz',
    'crr_scp_H7cV2jNsT9mL4qKp',
    'crr_jnt_W3zF9dRyX4hJ6bVn',
    'crr_ant_Q5vR2nJxP8mK9wHt'
  )
  AND NEW.deleted_at IS NULL
  AND NEW.is_active = TRUE
  AND NEW.approved_at IS NULL
  AND NEW.storefront_status = 'pending_approval' THEN
    NEW.storefront_status := 'live';
    NEW.approved_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_couriers_promote_seeded_live'
  ) THEN
    CREATE TRIGGER trg_couriers_promote_seeded_live
      BEFORE INSERT ON commerce.couriers
      FOR EACH ROW
      EXECUTE FUNCTION commerce.promote_seeded_couriers_live();
  END IF;
END $$;
