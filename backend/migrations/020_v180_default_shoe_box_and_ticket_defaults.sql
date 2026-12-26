-- Alpha Universal Sneakers — v1.8.0 Wave 3 Additive Expand-and-Contract Migration
-- Seeds default_shoe_box in ops.platform_settings and idempotently verifies
-- commerce.support_tickets status/priority CHECK constraints.
-- Zero destructive drops; safe to run repeatedly (2x idempotent).

-- 1. Seed Default Shoe Box dimensions & weight in ops.platform_settings
INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
VALUES (
  'default_shoe_box',
  '{"lengthCm":33,"widthCm":23,"heightCm":13,"weightGrams":1100}'::jsonb,
  NULL,
  NOW()
)
ON CONFLICT (key) DO NOTHING;

-- 2. Verify commerce.support_tickets status constraint allows 'open','in_progress','resolved','closed'
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'support_tickets_status_check'
    AND conrelid = 'commerce.support_tickets'::regclass;

  IF v_def IS NULL OR position('''in_progress''' in v_def) = 0 OR position('''closed''' in v_def) = 0 THEN
    ALTER TABLE commerce.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_status_check;
    ALTER TABLE commerce.support_tickets
      ADD CONSTRAINT support_tickets_status_check
      CHECK (status IN ('open', 'in_progress', 'resolved', 'closed'));
  END IF;
END $$;

-- 3. Verify commerce.support_tickets priority constraint allows 'low','normal','high','urgent'
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'chk_support_tickets_priority'
    AND conrelid = 'commerce.support_tickets'::regclass;

  IF v_def IS NULL OR position('''normal''' in v_def) = 0 OR position('''high''' in v_def) = 0 THEN
    ALTER TABLE commerce.support_tickets DROP CONSTRAINT IF EXISTS chk_support_tickets_priority;
    ALTER TABLE commerce.support_tickets
      ADD CONSTRAINT chk_support_tickets_priority
      CHECK (priority IN ('low', 'normal', 'high', 'urgent'));
  END IF;
END $$;
