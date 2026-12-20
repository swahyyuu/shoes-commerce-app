-- Alpha Universal Sneakers — Least-Privilege DB Roles & Append-Only Audit (002_roles_and_audit.sql)
-- Role passwords are supplied strictly via transaction-local set_config('aus.pw_*', ..., true) by migrate.ts.

DO $$
DECLARE
  pw_customer text := current_setting('aus.pw_customer', true);
  pw_ops text := current_setting('aus.pw_ops', true);
  pw_analytics_ro text := current_setting('aus.pw_analytics_ro', true);
  pw_worker text := current_setting('aus.pw_worker', true);
BEGIN
  IF pw_customer IS NULL OR pw_customer = '' THEN
    RAISE EXCEPTION 'Missing transaction-local setting aus.pw_customer';
  END IF;
  IF pw_ops IS NULL OR pw_ops = '' THEN
    RAISE EXCEPTION 'Missing transaction-local setting aus.pw_ops';
  END IF;
  IF pw_analytics_ro IS NULL OR pw_analytics_ro = '' THEN
    RAISE EXCEPTION 'Missing transaction-local setting aus.pw_analytics_ro';
  END IF;
  IF pw_worker IS NULL OR pw_worker = '' THEN
    RAISE EXCEPTION 'Missing transaction-local setting aus.pw_worker';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aus_customer_db_role') THEN
    EXECUTE format(
      'CREATE ROLE aus_customer_db_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION PASSWORD %L',
      pw_customer
    );
  ELSE
    EXECUTE format('ALTER ROLE aus_customer_db_role LOGIN PASSWORD %L', pw_customer);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aus_ops_db_role') THEN
    EXECUTE format(
      'CREATE ROLE aus_ops_db_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION PASSWORD %L',
      pw_ops
    );
  ELSE
    EXECUTE format('ALTER ROLE aus_ops_db_role LOGIN PASSWORD %L', pw_ops);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aus_analytics_ro_role') THEN
    EXECUTE format(
      'CREATE ROLE aus_analytics_ro_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION PASSWORD %L',
      pw_analytics_ro
    );
  ELSE
    EXECUTE format('ALTER ROLE aus_analytics_ro_role LOGIN PASSWORD %L', pw_analytics_ro);
  END IF;

  EXECUTE 'ALTER ROLE aus_analytics_ro_role SET statement_timeout = ''5s''';

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aus_worker_db_role') THEN
    EXECUTE format(
      'CREATE ROLE aus_worker_db_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION PASSWORD %L',
      pw_worker
    );
  ELSE
    EXECUTE format('ALTER ROLE aus_worker_db_role LOGIN PASSWORD %L', pw_worker);
  END IF;
END
$$;

-- Reset baseline privileges for deterministic idempotent re-runs
REVOKE ALL PRIVILEGES ON SCHEMA auth_customer, auth_staff, commerce, ops FROM PUBLIC, aus_customer_db_role, aus_ops_db_role, aus_analytics_ro_role, aus_worker_db_role;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA auth_customer, auth_staff, commerce, ops FROM PUBLIC, aus_customer_db_role, aus_ops_db_role, aus_analytics_ro_role, aus_worker_db_role;

-- =========================================================
-- 1. aus_customer_db_role (customer-api)
--    ZERO access to auth_staff.*, ops.pii_breakglass_grants, or ops.audit_logs reads.
-- =========================================================
GRANT USAGE ON SCHEMA auth_customer, commerce, ops TO aus_customer_db_role;

GRANT SELECT, INSERT, UPDATE ON
  auth_customer.users,
  auth_customer.sessions,
  auth_customer.pin_credentials,
  auth_customer.otp_challenges,
  auth_customer.sandbox_otp_inbox
TO aus_customer_db_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON auth_customer.passkeys TO aus_customer_db_role;

GRANT SELECT ON
  commerce.products,
  commerce.couriers,
  commerce.courier_service_tiers,
  commerce.flash_sales,
  ops.fee_configurations
TO aus_customer_db_role;

-- Allow verified-buyer review submission to recalculate aggregate rating on products
GRANT UPDATE (rating_avg, rating_count, updated_at) ON commerce.products TO aus_customer_db_role;

GRANT SELECT, UPDATE ON
  commerce.product_variants,
  commerce.coupons
TO aus_customer_db_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  commerce.cart_items,
  commerce.customer_addresses,
  commerce.attached_payment_methods,
  commerce.wishlists,
  commerce.back_in_stock_alerts
TO aus_customer_db_role;

GRANT SELECT, INSERT, UPDATE ON
  commerce.orders,
  commerce.return_exchange_requests,
  commerce.support_tickets,
  commerce.chat_threads,
  commerce.notifications
TO aus_customer_db_role;

GRANT SELECT, INSERT ON
  commerce.order_items,
  commerce.reviews,
  commerce.chat_messages,
  commerce.page_impressions,
  commerce.privacy_requests
TO aus_customer_db_role;

-- Append-only system audit event insert (NO SELECT/UPDATE/DELETE/TRUNCATE)
GRANT INSERT ON ops.audit_logs TO aus_customer_db_role;

-- =========================================================
-- 2. aus_ops_db_role (admin-dev-api)
--    Read-only on auth_customer.* (enforces Developer read-only PII vault at DB level).
-- =========================================================
GRANT USAGE ON SCHEMA auth_customer, auth_staff, commerce, ops TO aus_ops_db_role;

GRANT SELECT ON
  auth_customer.users,
  auth_customer.sessions,
  auth_customer.passkeys,
  auth_customer.sandbox_otp_inbox
TO aus_ops_db_role;

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA auth_staff TO aus_ops_db_role;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA commerce TO aus_ops_db_role;

GRANT SELECT, INSERT, UPDATE ON
  ops.fee_configurations,
  ops.pii_breakglass_grants
TO aus_ops_db_role;

-- Append + read on audit_logs (NO UPDATE/DELETE/TRUNCATE)
GRANT SELECT, INSERT ON ops.audit_logs TO aus_ops_db_role;

-- =========================================================
-- 3. aus_analytics_ro_role (admin-dev-api analytics pool)
--    Strictly SELECT-only on reporting tables (5s statement_timeout).
-- =========================================================
GRANT USAGE ON SCHEMA commerce, ops TO aus_analytics_ro_role;

GRANT SELECT ON
  commerce.orders,
  commerce.order_items,
  commerce.products,
  commerce.product_variants,
  commerce.coupons,
  commerce.page_impressions,
  commerce.return_exchange_requests,
  ops.fee_configurations
TO aus_analytics_ro_role;

-- =========================================================
-- 4. aus_worker_db_role (worker cron container)
-- =========================================================
GRANT USAGE ON SCHEMA auth_staff, commerce, ops TO aus_worker_db_role;

GRANT SELECT, UPDATE ON
  commerce.orders,
  commerce.product_variants,
  commerce.coupons,
  commerce.flash_sales,
  commerce.back_in_stock_alerts,
  auth_staff.staff_sessions,
  auth_staff.staff_accounts,
  ops.pii_breakglass_grants
TO aus_worker_db_role;

GRANT SELECT ON
  commerce.order_items,
  commerce.products
TO aus_worker_db_role;

GRANT SELECT, INSERT ON commerce.notifications TO aus_worker_db_role;
GRANT INSERT ON ops.audit_logs TO aus_worker_db_role;

-- =========================================================
-- 5. Append-Only Enforcement on ops.audit_logs (Privileges + Trigger)
-- =========================================================
REVOKE UPDATE, DELETE, TRUNCATE ON ops.audit_logs
FROM PUBLIC, aus_customer_db_role, aus_ops_db_role, aus_analytics_ro_role, aus_worker_db_role;

CREATE OR REPLACE FUNCTION ops.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ops.audit_logs is append-only; % is forbidden', TG_OP
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update_delete ON ops.audit_logs;
CREATE TRIGGER trg_audit_logs_no_update_delete
BEFORE UPDATE OR DELETE ON ops.audit_logs
FOR EACH ROW EXECUTE FUNCTION ops.prevent_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON ops.audit_logs;
CREATE TRIGGER trg_audit_logs_no_truncate
BEFORE TRUNCATE ON ops.audit_logs
FOR EACH STATEMENT EXECUTE FUNCTION ops.prevent_audit_log_mutation();
