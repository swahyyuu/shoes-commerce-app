-- Minimal least-privilege grant for worker back-in-stock email delivery (FR-21).
-- Exposes ONLY id, email_enc, status; zero access to passwords, PINs, OTPs, phones, or sessions.
GRANT USAGE ON SCHEMA auth_customer TO aus_worker_db_role;
GRANT SELECT (id, email_enc, status) ON auth_customer.users TO aus_worker_db_role;
