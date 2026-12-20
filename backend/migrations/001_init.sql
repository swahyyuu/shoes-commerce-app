-- Alpha Universal Sneakers — Idempotent V1.0 Schema Baseline (001_init.sql)
-- Expand-and-contract safe: CREATE SCHEMA/TABLE/INDEX IF NOT EXISTS only.

CREATE SCHEMA IF NOT EXISTS auth_customer;
CREATE SCHEMA IF NOT EXISTS auth_staff;
CREATE SCHEMA IF NOT EXISTS commerce;
CREATE SCHEMA IF NOT EXISTS ops;

-- =========================================================
-- 1. CUSTOMER AUTH REALM (Better Auth + PIN + Multi-Channel OTP)
-- =========================================================
CREATE TABLE IF NOT EXISTS auth_customer.users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email_enc TEXT NOT NULL,
  email_hmac TEXT NOT NULL UNIQUE,
  email_masked TEXT NOT NULL,
  phone_enc TEXT NOT NULL,
  phone_hmac TEXT NOT NULL UNIQUE,
  phone_masked TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  terms_version TEXT NOT NULL,
  terms_accepted_at TIMESTAMPTZ NOT NULL,
  theme_preference TEXT NOT NULL DEFAULT 'system' CHECK (theme_preference IN ('light','dark','system')),
  avatar_path TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','anonymized')),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_customer.sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NOT NULL,
  ip_summary TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_step_up_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_customer.passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter BIGINT NOT NULL DEFAULT 0,
  device_type TEXT NOT NULL,
  backed_up BOOLEAN NOT NULL DEFAULT FALSE,
  transports TEXT,
  name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_customer.pin_credentials (
  user_id TEXT PRIMARY KEY REFERENCES auth_customer.users(id),
  pin_hash TEXT NOT NULL,
  failed_attempts INT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_customer.otp_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES auth_customer.users(id),
  destination_hmac TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  purpose TEXT NOT NULL CHECK (purpose IN ('signup','pin_reset','dormant_verify','step_up','contact_change')),
  code_hash TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts <= 5),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_customer.sandbox_otp_inbox (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  recipient_masked TEXT NOT NULL,
  purpose TEXT NOT NULL,
  preview_body TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================
-- 2. STAFF AUTH REALM (Better Auth + TOTP + Presence + Idle Timeout)
-- =========================================================
CREATE TABLE IF NOT EXISTS auth_staff.staff_accounts (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('ordinary_admin','admin_manager','developer')),
  status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('pending_verification','active','suspended')),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  totp_secret_enc TEXT,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  last_totp_step BIGINT,
  theme_preference TEXT NOT NULL DEFAULT 'system' CHECK (theme_preference IN ('light','dark','system')),
  presence_status TEXT NOT NULL DEFAULT 'offline' CHECK (presence_status IN ('online','idle','offline')),
  last_seen_at TIMESTAMPTZ,
  created_by_staff_id TEXT REFERENCES auth_staff.staff_accounts(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_staff.staff_sessions (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES auth_staff.staff_accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  totp_verified BOOLEAN NOT NULL DEFAULT FALSE,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  ip_summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_staff.totp_backup_codes (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES auth_staff.staff_accounts(id),
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_staff.onboarding_tokens (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES auth_staff.staff_accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================
-- 3. COMMERCE DOMAIN (Catalog, Variants, Cart, Coupons, Orders, Reviews, Returns, Chat, Help)
-- =========================================================
CREATE TABLE IF NOT EXISTS commerce.products (
  id TEXT PRIMARY KEY,
  public_id_a TEXT NOT NULL,
  public_id_b TEXT NOT NULL,
  seo_slug TEXT NOT NULL,
  sku_base_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  brand TEXT NOT NULL,
  brand_origin TEXT NOT NULL CHECK (brand_origin IN ('local','imported')),
  gender TEXT NOT NULL CHECK (gender IN ('men','women','unisex','kids')),
  description TEXT NOT NULL,
  weight_grams INT NOT NULL CHECK (weight_grams BETWEEN 100 AND 5000),
  images_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  rating_avg NUMERIC(2,1) NOT NULL DEFAULT 0.0,
  rating_count INT NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (public_id_a, public_id_b)
);

CREATE TABLE IF NOT EXISTS commerce.product_variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES commerce.products(id),
  colorway TEXT NOT NULL,
  size_eu NUMERIC(3,1) NOT NULL CHECK (size_eu BETWEEN 35 AND 48),
  size_us TEXT NOT NULL,
  size_uk TEXT NOT NULL,
  size_cm TEXT NOT NULL,
  price_idr BIGINT NOT NULL CHECK (price_idr > 0),
  sale_price_idr BIGINT CHECK (sale_price_idr IS NULL OR sale_price_idr > 0),
  stock_available INT NOT NULL DEFAULT 0 CHECK (stock_available >= 0),
  stock_reserved INT NOT NULL DEFAULT 0 CHECK (stock_reserved >= 0),
  low_stock_threshold INT NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, colorway, size_eu)
);

CREATE TABLE IF NOT EXISTS commerce.customer_addresses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  label TEXT NOT NULL,
  recipient_name_enc TEXT NOT NULL,
  recipient_phone_enc TEXT NOT NULL,
  province TEXT NOT NULL,
  city TEXT NOT NULL,
  district TEXT NOT NULL,
  postal_code TEXT NOT NULL CHECK (postal_code ~ '^\d{5}$'),
  street_address_enc TEXT NOT NULL,
  latitude_enc TEXT NOT NULL,
  longitude_enc TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.couriers (
  id TEXT PRIMARY KEY,
  courier_code TEXT NOT NULL UNIQUE,
  courier_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  tracking_url_template TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.courier_service_tiers (
  id TEXT PRIMARY KEY,
  courier_id TEXT NOT NULL REFERENCES commerce.couriers(id),
  tier_name TEXT NOT NULL,
  pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('flat_idr','per_kg_idr')),
  base_rate_idr BIGINT NOT NULL CHECK (base_rate_idr >= 0),
  eta_min_days INT NOT NULL CHECK (eta_min_days >= 1),
  eta_max_days INT NOT NULL CHECK (eta_max_days >= eta_min_days),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS commerce.coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  terms_summary TEXT NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage','fixed_idr')),
  discount_value INT NOT NULL CHECK (discount_value > 0),
  max_discount_idr BIGINT,
  min_order_idr BIGINT NOT NULL DEFAULT 0 CHECK (min_order_idr >= 0),
  scope_origin TEXT CHECK (scope_origin IN ('local','imported')),
  scope_gender TEXT CHECK (scope_gender IN ('men','women','unisex','kids')),
  scope_brand TEXT,
  per_user_limit INT NOT NULL DEFAULT 1 CHECK (per_user_limit >= 1),
  global_usage_limit INT NOT NULL CHECK (global_usage_limit >= 1),
  global_used_count INT NOT NULL DEFAULT 0 CHECK (global_used_count >= 0 AND global_used_count <= global_usage_limit),
  starts_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.cart_items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  variant_id TEXT NOT NULL REFERENCES commerce.product_variants(id),
  quantity INT NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  item_note TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, variant_id)
);

CREATE TABLE IF NOT EXISTS commerce.orders (
  id TEXT PRIMARY KEY,
  order_token TEXT NOT NULL UNIQUE,
  lookup_code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  status TEXT NOT NULL CHECK (status IN ('pending_payment','paid','packing','shipped','delivered','cancelled','refunded')),
  payment_channel TEXT NOT NULL CHECK (payment_channel IN ('gopay','ovo','dana','va_bca','va_bni','va_bri','va_mandiri','va_permata','qris','alfamart','indomaret')),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('unpaid','paid','expired','refunded')),
  payment_reference_code TEXT NOT NULL,
  payment_expires_at TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  merchandise_subtotal_idr BIGINT NOT NULL CHECK (merchandise_subtotal_idr >= 0),
  coupon_id TEXT REFERENCES commerce.coupons(id),
  coupon_code_snapshot TEXT,
  discount_amount_idr BIGINT NOT NULL DEFAULT 0 CHECK (discount_amount_idr >= 0),
  net_merchandise_idr BIGINT NOT NULL CHECK (net_merchandise_idr >= 0),
  shipping_fee_idr BIGINT NOT NULL CHECK (shipping_fee_idr >= 0),
  service_charge_type_snapshot TEXT NOT NULL,
  service_charge_value_snapshot INT NOT NULL,
  service_charge_amount_idr BIGINT NOT NULL DEFAULT 0,
  tax_mode_snapshot TEXT NOT NULL CHECK (tax_mode_snapshot IN ('exclusive','inclusive')),
  tax_rate_percent_snapshot NUMERIC(5,2) NOT NULL,
  tax_amount_idr BIGINT NOT NULL DEFAULT 0,
  total_payment_idr BIGINT NOT NULL CHECK (total_payment_idr >= 0),
  courier_name_snapshot TEXT NOT NULL,
  courier_tier_snapshot TEXT NOT NULL,
  tracking_url_template_snapshot TEXT,
  awb_tracking_number TEXT,
  shipping_province TEXT NOT NULL,
  shipping_snapshot_enc TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS commerce.order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES commerce.orders(id),
  product_id TEXT NOT NULL REFERENCES commerce.products(id),
  variant_id TEXT NOT NULL REFERENCES commerce.product_variants(id),
  product_name_snapshot TEXT NOT NULL,
  brand_snapshot TEXT NOT NULL,
  brand_origin_snapshot TEXT NOT NULL,
  gender_snapshot TEXT NOT NULL,
  colorway_snapshot TEXT NOT NULL,
  size_eu_snapshot NUMERIC(3,1) NOT NULL,
  unit_price_idr BIGINT NOT NULL,
  quantity INT NOT NULL CHECK (quantity >= 1),
  item_note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS commerce.attached_payment_methods (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  channel TEXT NOT NULL,
  masked_label TEXT NOT NULL,
  token_ref TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.reviews (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES commerce.orders(id),
  product_id TEXT NOT NULL REFERENCES commerce.products(id),
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL,
  photos_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, product_id)
);

CREATE TABLE IF NOT EXISTS commerce.return_exchange_requests (
  id TEXT PRIMARY KEY,
  request_code TEXT NOT NULL UNIQUE,
  order_id TEXT NOT NULL REFERENCES commerce.orders(id),
  order_item_id TEXT NOT NULL REFERENCES commerce.order_items(id),
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  request_type TEXT NOT NULL CHECK (request_type IN ('refund','size_exchange')),
  requested_variant_id TEXT REFERENCES commerce.product_variants(id),
  reason TEXT NOT NULL,
  proof_photos_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('requested','approved','rejected','return_shipped','return_received','replacement_shipped','completed','refunded')),
  customer_return_awb TEXT,
  replacement_awb TEXT,
  restocked_original BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.wishlists (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  product_id TEXT NOT NULL REFERENCES commerce.products(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS commerce.back_in_stock_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  variant_id TEXT NOT NULL REFERENCES commerce.product_variants(id),
  notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, variant_id)
);

CREATE TABLE IF NOT EXISTS commerce.flash_sales (
  id TEXT PRIMARY KEY,
  promo_slug TEXT UNIQUE,
  title TEXT NOT NULL,
  banner_subtitle TEXT NOT NULL,
  banner_image_path TEXT,
  discount_percent INT NOT NULL CHECK (discount_percent BETWEEN 1 AND 80),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
  status TEXT NOT NULL CHECK (status IN ('scheduled','active','ended','cancelled')),
  target_product_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.support_tickets (
  id TEXT PRIMARY KEY,
  ticket_code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  category TEXT NOT NULL,
  order_lookup_code TEXT,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.chat_threads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  topic TEXT NOT NULL CHECK (topic IN ('product_inquiry','order_support','general_help')),
  product_id TEXT REFERENCES commerce.products(id),
  order_lookup_code TEXT,
  assigned_staff_id TEXT REFERENCES auth_staff.staff_accounts(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting_customer','resolved')),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.chat_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES commerce.chat_threads(id),
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer','staff')),
  sender_id TEXT NOT NULL,
  sender_display_name TEXT NOT NULL,
  sender_role_label TEXT,
  body TEXT NOT NULL,
  attachment_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.notifications (
  id TEXT PRIMARY KEY,
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('customer','staff')),
  recipient_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link_path TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.page_impressions (
  id TEXT PRIMARY KEY,
  surface TEXT NOT NULL,
  gender_category TEXT,
  brand_origin TEXT,
  product_id TEXT,
  visitor_session_hash TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.privacy_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  request_type TEXT NOT NULL CHECK (request_type IN ('export','deletion')),
  status TEXT NOT NULL CHECK (status IN ('completed','blocked_active_orders','processing')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================
-- 4. OPS & GOVERNANCE DOMAIN (Developer Fees, PII Break-Glass, Append-Only Audit)
-- =========================================================
CREATE TABLE IF NOT EXISTS ops.fee_configurations (
  id TEXT PRIMARY KEY,
  tax_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  tax_rate_percent NUMERIC(5,2) NOT NULL DEFAULT 11.00 CHECK (tax_rate_percent BETWEEN 0 AND 50),
  tax_mode TEXT NOT NULL DEFAULT 'exclusive' CHECK (tax_mode IN ('exclusive','inclusive')),
  service_charge_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  service_charge_type TEXT NOT NULL DEFAULT 'flat_idr' CHECK (service_charge_type IN ('flat_idr','percentage')),
  service_charge_value INT NOT NULL DEFAULT 2500 CHECK (service_charge_value >= 0),
  service_charge_label TEXT NOT NULL DEFAULT 'Service Charge',
  service_charge_taxable BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_staff_id TEXT REFERENCES auth_staff.staff_accounts(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ops.pii_breakglass_grants (
  id TEXT PRIMARY KEY,
  requested_by_manager_id TEXT NOT NULL REFERENCES auth_staff.staff_accounts(id),
  approved_by_developer_id TEXT REFERENCES auth_staff.staff_accounts(id),
  scope TEXT NOT NULL CHECK (scope IN ('single_customer','full_directory')),
  target_customer_id TEXT REFERENCES auth_customer.users(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','active','revoked','expired','rejected')),
  granted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ops.audit_logs (
  id TEXT PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('ordinary_admin','admin_manager','developer','system')),
  event_type TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  before_json JSONB,
  after_json JSONB,
  ip_summary TEXT NOT NULL,
  reason TEXT
);

-- Performance & Search Indexes
CREATE INDEX IF NOT EXISTS idx_products_facets ON commerce.products (brand_origin, gender, brand) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_products_name_trgm ON commerce.products USING GIN (to_tsvector('simple', name || ' ' || brand || ' ' || sku_base_code));
CREATE INDEX IF NOT EXISTS idx_variants_product_size ON commerce.product_variants (product_id, size_eu);
CREATE INDEX IF NOT EXISTS idx_orders_user_status ON commerce.orders (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_unpaid_expiry ON commerce.orders (payment_expires_at) WHERE status = 'pending_payment';
CREATE INDEX IF NOT EXISTS idx_orders_analytics ON commerce.orders (created_at, status, shipping_province, payment_channel);
CREATE INDEX IF NOT EXISTS idx_impressions_analytics ON commerce.page_impressions (occurred_at, gender_category, surface);
CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON commerce.chat_messages (thread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_scope ON ops.audit_logs (target_type, event_type, occurred_at DESC);
