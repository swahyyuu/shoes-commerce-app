-- Alpha Universal Sneakers — v1.11.0 Wave 2 Additive Expand-and-Contract Migration
-- 028_v1110_return_relist_and_verifier_stamp.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, least-privilege grants.

-- 1. Extend commerce.return_exchange_requests with queue listing flag and verifier staff FK
ALTER TABLE commerce.return_exchange_requests
  ADD COLUMN IF NOT EXISTS listed_in_returns_queue BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS evidence_verified_by_staff_id TEXT NULL
    REFERENCES auth_staff.staff_accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_return_exchange_requests_listed_queue
  ON commerce.return_exchange_requests (listed_in_returns_queue, created_at DESC);

-- Idempotent backfill: unlist invalid-evidence returns whose linked support ticket is open/in_progress
UPDATE commerce.return_exchange_requests r
SET listed_in_returns_queue = FALSE
WHERE r.evidence_verdict = 'invalid'
  AND r.listed_in_returns_queue = TRUE
  AND EXISTS (
    SELECT 1
    FROM commerce.support_tickets st
    WHERE (st.id = r.source_ticket_id OR st.linked_return_id = r.id)
      AND st.status IN ('open', 'in_progress')
  );

-- 2. Create append-only operational timeline table for return status transitions
--    (avoids exposing ops.audit_logs directly to Basic Admin / Admin Manager)
CREATE TABLE IF NOT EXISTS commerce.return_status_history (
  id TEXT PRIMARY KEY,
  return_request_id TEXT NOT NULL
    REFERENCES commerce.return_exchange_requests(id) ON DELETE CASCADE,
  from_status TEXT NULL,
  to_status TEXT NOT NULL,
  event_type TEXT NOT NULL,
  note TEXT NULL,
  actor_staff_id TEXT NULL
    REFERENCES auth_staff.staff_accounts(id) ON DELETE SET NULL,
  actor_name TEXT NULL,
  actor_role TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_return_status_history_return_created
  ON commerce.return_status_history (return_request_id, created_at ASC);

-- 3. Idempotent backfill for existing returns using deterministic IDs (0 duplicates on 2x run)
INSERT INTO commerce.return_status_history (
  id, return_request_id, from_status, to_status, event_type, note,
  actor_staff_id, actor_name, actor_role, created_at
)
SELECT
  'rsh_bf_created_' || r.id,
  r.id,
  NULL,
  'pending_review',
  'created',
  CASE
    WHEN st.ticket_code IS NOT NULL THEN 'Escalated from Support Ticket ' || st.ticket_code
    ELSE 'Return request created'
  END,
  st.assignee_staff_id,
  COALESCE(st.assignee_display_name, asa.full_name, 'Alpha Operations'),
  CASE asa.role
    WHEN 'admin_manager' THEN 'Admin Manager'
    WHEN 'ordinary_admin' THEN 'Basic Admin'
    WHEN 'developer' THEN 'Developer'
    ELSE 'Staff'
  END,
  r.created_at
FROM commerce.return_exchange_requests r
LEFT JOIN commerce.support_tickets st ON st.id = r.source_ticket_id
LEFT JOIN auth_staff.staff_accounts asa ON asa.id = st.assignee_staff_id
ON CONFLICT (id) DO NOTHING;

INSERT INTO commerce.return_status_history (
  id, return_request_id, from_status, to_status, event_type, note,
  actor_staff_id, actor_name, actor_role, created_at
)
SELECT
  'rsh_bf_rev_' || r.id,
  r.id,
  'pending_review',
  'reviewing',
  'review_started',
  'Review started to unlock evidence checklist',
  r.review_started_by_staff_id,
  COALESCE(rsa.full_name, 'Alpha Operations'),
  CASE rsa.role
    WHEN 'admin_manager' THEN 'Admin Manager'
    WHEN 'ordinary_admin' THEN 'Basic Admin'
    WHEN 'developer' THEN 'Developer'
    ELSE 'Staff'
  END,
  r.review_started_at
FROM commerce.return_exchange_requests r
LEFT JOIN auth_staff.staff_accounts rsa ON rsa.id = r.review_started_by_staff_id
WHERE r.review_started_at IS NOT NULL
ON CONFLICT (id) DO NOTHING;

INSERT INTO commerce.return_status_history (
  id, return_request_id, from_status, to_status, event_type, note,
  actor_staff_id, actor_name, actor_role, created_at
)
SELECT
  'rsh_bf_verdict_' || r.id,
  r.id,
  'reviewing',
  CASE
    WHEN r.evidence_verdict = 'valid' THEN 'done_review'
    ELSE r.status
  END,
  CASE
    WHEN r.evidence_verdict = 'valid' THEN 'evidence_valid_locked'
    ELSE 'evidence_invalid_reopened'
  END,
  COALESCE(NULLIF(r.evidence_verdict_notes, ''), CASE
    WHEN r.evidence_verdict = 'valid' THEN 'Evidence verified valid and locked'
    ELSE 'Evidence marked invalid; linked ticket re-opened'
  END),
  r.evidence_verified_by_staff_id,
  COALESCE(vsa.full_name, 'Alpha Operations'),
  CASE vsa.role
    WHEN 'admin_manager' THEN 'Admin Manager'
    WHEN 'ordinary_admin' THEN 'Basic Admin'
    WHEN 'developer' THEN 'Developer'
    ELSE 'Staff'
  END,
  COALESCE(r.evidence_verified_at, r.updated_at, r.created_at)
FROM commerce.return_exchange_requests r
LEFT JOIN auth_staff.staff_accounts vsa ON vsa.id = r.evidence_verified_by_staff_id
WHERE r.evidence_verdict IN ('valid', 'invalid')
ON CONFLICT (id) DO NOTHING;

INSERT INTO commerce.return_status_history (
  id, return_request_id, from_status, to_status, event_type, note,
  actor_staff_id, actor_name, actor_role, created_at
)
SELECT
  'rsh_bf_cur_' || r.id,
  r.id,
  CASE
    WHEN r.status = 'packing' THEN 'done_review'
    WHEN r.status IN ('shipping', 'in_transit', 'return_shipped', 'replacement_shipped') THEN 'packing'
    WHEN r.status IN ('delivered', 'refunded', 'completed', 'exchanged') THEN 'shipping'
    ELSE 'reviewing'
  END,
  CASE
    WHEN r.status IN ('in_transit', 'return_shipped', 'replacement_shipped') THEN 'shipping'
    WHEN r.status = 'completed' THEN 'refunded'
    WHEN r.status = 'exchanged' THEN 'delivered'
    ELSE r.status
  END,
  CASE
    WHEN r.status = 'packing' THEN 'moved_to_packing'
    WHEN r.status IN ('shipping', 'in_transit', 'return_shipped', 'replacement_shipped') THEN 'shipped'
    WHEN r.status IN ('delivered', 'exchanged') THEN 'delivered'
    WHEN r.status IN ('refunded', 'completed') THEN 'refunded'
    ELSE 'rejected'
  END,
  'Backfilled fulfillment milestone',
  r.review_started_by_staff_id,
  COALESCE(rsa.full_name, 'Alpha Operations'),
  CASE rsa.role
    WHEN 'admin_manager' THEN 'Admin Manager'
    WHEN 'ordinary_admin' THEN 'Basic Admin'
    WHEN 'developer' THEN 'Developer'
    ELSE 'Staff'
  END,
  COALESCE(r.updated_at, r.created_at) + INTERVAL '1 millisecond'
FROM commerce.return_exchange_requests r
LEFT JOIN auth_staff.staff_accounts rsa ON rsa.id = r.review_started_by_staff_id
WHERE r.status IN (
  'packing', 'shipping', 'in_transit', 'return_shipped', 'replacement_shipped',
  'delivered', 'refunded', 'completed', 'exchanged', 'rejected'
)
ON CONFLICT (id) DO NOTHING;

-- 4. Least-privilege DB grants: aus_ops_db_role SELECT + INSERT only (append-only);
--    revoked from PUBLIC, customer, analytics RO, and worker.
REVOKE ALL ON commerce.return_status_history
  FROM PUBLIC, aus_customer_db_role, aus_analytics_ro_role, aus_worker_db_role, aus_ops_db_role;

GRANT SELECT, INSERT ON commerce.return_status_history TO aus_ops_db_role;
