-- Alpha Universal Sneakers — v1.6.0 Wave 3 Additive Schema (013_v160_support_priority_assignee.sql)
-- Expand-and-contract safe: zero destructive drops, preserves existing support tickets & chat threads.
-- Note: commerce.chat_threads.assigned_staff_id already exists (001_init.sql).

-- 1. Support Tickets: priority & staff assignee (FR-add-09; TEXT matches auth_staff.staff_accounts.id)
ALTER TABLE commerce.support_tickets
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS assignee_staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_support_tickets_priority'
  ) THEN
    ALTER TABLE commerce.support_tickets
      ADD CONSTRAINT chk_support_tickets_priority
      CHECK (priority IN ('low', 'normal', 'high', 'urgent'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_support_tickets_priority_assignee
  ON commerce.support_tickets (priority, assignee_staff_id, status);

-- 2. Platform settings defaults for Wave 3 modals
INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
VALUES
  (
    'chat_settings',
    '{"autoCloseInactiveDays":30,"defaultAssignmentMode":"manual","requireProductContext":true,"greetingMessage":"Hi! An Alpha Operations specialist will reply shortly."}'::jsonb,
    NULL,
    NOW()
  ),
  (
    'ticket_settings',
    '{"defaultPriority":"normal","slaFirstResponseMinutes":30,"slaResolutionHours":24,"allowCustomerAttachments":true}'::jsonb,
    NULL,
    NOW()
  ),
  (
    'analytics_config',
    '{"defaultWindowDays":30,"currencyUnit":"juta_idr","showComparisonDelta":true,"conversionTargetPercent":2.5}'::jsonb,
    NULL,
    NOW()
  ),
  (
    'report_config',
    '{"defaultWindowDays":20,"includeZeroValueOrders":false,"reconciliationMode":"wib_calendar","defaultExportFormat":"csv"}'::jsonb,
    NULL,
    NOW()
  )
ON CONFLICT (key) DO NOTHING;
