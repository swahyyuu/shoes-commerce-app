-- Alpha Universal Sneakers — v1.10.0 Wave 2 Additive Expand-and-Contract Migration
-- 024_v1100_ticket_low_priority_and_history.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, least-privilege grants.

-- 1. Expand commerce.support_tickets priority CHECK constraint to allow 'low' alongside 'normal', 'high', 'urgent'
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'chk_support_tickets_priority'
    AND conrelid = 'commerce.support_tickets'::regclass;

  IF v_def IS NULL
     OR position('''low''' in v_def) = 0
     OR position('''normal''' in v_def) = 0
     OR position('''high''' in v_def) = 0
     OR position('''urgent''' in v_def) = 0 THEN
    ALTER TABLE commerce.support_tickets DROP CONSTRAINT IF EXISTS chk_support_tickets_priority;
    ALTER TABLE commerce.support_tickets
      ADD CONSTRAINT chk_support_tickets_priority
      CHECK (priority IN ('low', 'normal', 'high', 'urgent'));
  END IF;
END $$;

-- 2. Create ticket-scoped Status Change History table (non-PII audit trail readable on ticket detail by all staff roles)
CREATE TABLE IF NOT EXISTS commerce.support_ticket_status_history (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES commerce.support_tickets(id) ON DELETE CASCADE,
  from_status TEXT NULL,
  to_status TEXT NOT NULL,
  actor_staff_id TEXT NULL,
  actor_display_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  note TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_status_history_ticket_created
  ON commerce.support_ticket_status_history (ticket_id, created_at ASC);

-- 3. Idempotent backfill for existing tickets with zero history rows (safe on 2nd run)
WITH missing AS (
  SELECT
    st.id AS ticket_id,
    st.status,
    st.assignee_staff_id,
    COALESCE(st.assignee_display_name, sa.full_name) AS staff_name,
    sa.role AS staff_role,
    st.created_at,
    st.in_progress_at,
    st.resolved_at,
    st.closed_at,
    st.updated_at
  FROM commerce.support_tickets st
  LEFT JOIN auth_staff.staff_accounts sa ON sa.id = st.assignee_staff_id
  WHERE NOT EXISTS (
    SELECT 1
    FROM commerce.support_ticket_status_history h
    WHERE h.ticket_id = st.id
  )
)
INSERT INTO commerce.support_ticket_status_history (
  id,
  ticket_id,
  from_status,
  to_status,
  actor_staff_id,
  actor_display_name,
  actor_role,
  note,
  created_at
)
SELECT
  'sth_bf_open_' || m.ticket_id,
  m.ticket_id,
  NULL,
  'open',
  NULL,
  'Customer',
  'Customer',
  'Support ticket submitted',
  m.created_at
FROM missing m
UNION ALL
SELECT
  'sth_bf_cur_' || m.ticket_id,
  m.ticket_id,
  'open',
  m.status,
  m.assignee_staff_id,
  COALESCE(m.staff_name, 'Alpha Operations'),
  CASE m.staff_role
    WHEN 'admin_manager' THEN 'Admin Manager'
    WHEN 'ordinary_admin' THEN 'Basic Admin'
    WHEN 'developer' THEN 'Developer'
    ELSE 'Staff'
  END,
  'Backfilled status milestone',
  COALESCE(m.closed_at, m.resolved_at, m.in_progress_at, m.updated_at, m.created_at)
FROM missing m
WHERE m.status <> 'open'
ON CONFLICT (id) DO NOTHING;

-- 4. Least-privilege DB grants: aus_ops_db_role SELECT + INSERT only; revoked from customer, analytics RO, and worker
REVOKE ALL ON commerce.support_ticket_status_history
  FROM PUBLIC, aus_customer_db_role, aus_analytics_ro_role, aus_worker_db_role, aus_ops_db_role;

GRANT SELECT, INSERT ON commerce.support_ticket_status_history TO aus_ops_db_role;
