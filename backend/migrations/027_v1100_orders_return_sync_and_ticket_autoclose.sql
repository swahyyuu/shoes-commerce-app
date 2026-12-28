-- Alpha Universal Sneakers — v1.10.0 Wave 10 Additive Expand-and-Contract Migration
-- 027_v1100_orders_return_sync_and_ticket_autoclose.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, least-privilege preserved.

-- 1. Backfill any resting status='resolved' support tickets to status='closed'
--    and insert missing Resolved -> Auto-Closed history rows idempotently.
WITH resting_resolved AS (
  SELECT
    st.id AS ticket_id,
    st.assignee_staff_id,
    COALESCE(st.assignee_display_name, sa.full_name, 'Alpha Operations') AS staff_name,
    CASE sa.role
      WHEN 'admin_manager' THEN 'Admin Manager'
      WHEN 'ordinary_admin' THEN 'Basic Admin'
      WHEN 'developer' THEN 'Developer'
      ELSE 'Staff'
    END AS staff_role,
    COALESCE(st.closed_at, st.resolved_at, st.updated_at, NOW()) AS closed_ts
  FROM commerce.support_tickets st
  LEFT JOIN auth_staff.staff_accounts sa ON sa.id = st.assignee_staff_id
  WHERE st.status = 'resolved'
),
inserted_history AS (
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
    'sth_bf_autoclose_' || r.ticket_id,
    r.ticket_id,
    'resolved',
    'closed',
    r.assignee_staff_id,
    r.staff_name,
    r.staff_role,
    'Auto-closed upon resolution (migration 027 backfill)',
    r.closed_ts + INTERVAL '1 millisecond'
  FROM resting_resolved r
  WHERE NOT EXISTS (
    SELECT 1
    FROM commerce.support_ticket_status_history h
    WHERE h.ticket_id = r.ticket_id
      AND h.from_status = 'resolved'
      AND h.to_status = 'closed'
  )
  ON CONFLICT (id) DO NOTHING
  RETURNING ticket_id
)
UPDATE commerce.support_tickets st
SET status = 'closed',
    resolved_at = COALESCE(st.resolved_at, st.updated_at, NOW()),
    closed_at = COALESCE(st.closed_at, st.resolved_at, st.updated_at, NOW()),
    updated_at = NOW()
FROM resting_resolved r
WHERE st.id = r.ticket_id;

-- 2. Reset any unverified return evidence checklist so it starts completely blank/empty.
UPDATE commerce.return_exchange_requests
SET evidence_checklist_json = '{}'::jsonb,
    updated_at = NOW()
WHERE evidence_verdict IS NULL
  AND evidence_checklist_json IS DISTINCT FROM '{}'::jsonb;

-- 3. Add nullable source_return_request_id FK on commerce.orders for 1:1 Return sync
--    (reuses existing payment_status CHECK IN ('unpaid','paid','expired','refunded')).
ALTER TABLE commerce.orders
  ADD COLUMN IF NOT EXISTS source_return_request_id TEXT NULL
    REFERENCES commerce.return_exchange_requests(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_orders_source_return_request_id
  ON commerce.orders (source_return_request_id)
  WHERE source_return_request_id IS NOT NULL;

-- 4. Backfill source_return_request_id on orders with a completed return request
UPDATE commerce.orders o
SET source_return_request_id = sub.ret_id
FROM (
  SELECT DISTINCT ON (order_id) id AS ret_id, order_id
  FROM commerce.return_exchange_requests
  WHERE status IN ('delivered', 'refunded', 'completed', 'exchanged')
  ORDER BY order_id, updated_at DESC, created_at DESC
) sub
WHERE o.id = sub.order_id
  AND o.source_return_request_id IS NULL;
