# System Architecture & Technical Contract: Alpha Universal Sneakers

- **Status:** Locked V1.0 Kickoff Baseline (Immutable after Stage 2)
- **Version:** 1.0.0
- **Linked Specs:** `docs/PRD.md`, `docs/DESIGN.md`, `docs/stories.md`, `docs/PLAN.md`, `docs/ROADMAP_V1_1.md`, `docs/releases/`, `CHANGELOG.md`
- **Target Pipeline:** `Stage 0A -> 0B -> 0C (Visual Freeze) -> 1 -> 2 -> 2B (Checkpoint A App Security & Pre-DevOps Freeze) -> 3 (CI/CD & Checkpoint B Infra Security) -> 4 -> Mode B`

---

## 1. Deployment Scope, Cost Ceiling & Locked Stack

| Dimension | Locked V1.0 Decision |
| :--- | :--- |
| **Deployment Tier & Monthly Cost Ceiling** | **Tier 1** — **`$0`** local development build (Docker Compose) · **`$7–$15/mo`** target live single-VPS production deployment (Docker Compose + Caddy auto-TLS) |
| **Repository Topology** | **Single `pnpm` Monorepo** with strict separation between `customer/` and `admin-dev/` layouts (frontend), logic (backend), and mirrored detached `tests/` folders, anchored by `shared/` |
| **Service Architecture** | **Role-Isolated Micro-Split (5 App Containers + Postgres + Redis + Caddy):** `customer-web`, `admin-dev-web`, `customer-api`, `admin-dev-api`, and `worker` sharing one ACID PostgreSQL 16 instance via separate least-privilege DB roles |
| **Frontend Stack** | **React 19 + Vite + TypeScript + Tailwind CSS v4 + React Router v7 + TanStack Query + Motion (`motion` + auto-activated `animate` skill) + Recharts + Leaflet (OpenStreetMap `$0` tiles)** |
| **Backend & Auth Stack** | **Node.js 26 LTS + TypeScript + Fastify + Zod + Drizzle ORM + Better Auth** (dual isolated instances with custom **Argon2id** hashing, `twoFactor` TOTP, WebAuthn Passkeys, plus custom 6-digit PIN lockout, multi-channel OTP, and role idle timeouts) + **`pdfkit`** + streaming CSV |
| **ACID Database & Realtime Broker** | **PostgreSQL 16** (`SELECT ... FOR UPDATE` atomic stock/coupon/exchange locks + DB-enforced append-only `audit_logs`) + **1 lightweight authenticated Redis 7 Alpine container** (`maxmemory 64mb`, strictly for cross-container Pub/Sub -> SSE and sliding-window rate limiting) |
| **CI/CD & Container Registry** | **GitHub Actions + GitHub Container Registry (`ghcr.io`)** (`$0` public repository) |
| **Explicitly Dropped Infra (Tier 1 Guardrail)** | **Dropped from V1 runtime:** Kubernetes (`K3s`/`EKS`/`GKE`), Helm, Argo CD, Prometheus/Grafana/Loki/Alertmanager, OpenTelemetry collector, managed S3/MinIO object storage, BullMQ/Redis job queues, and dedicated self-hosted CI runners. *(All 7 external boundaries remain wrapped behind thin DIP adapters so AWS/GCP/K8s migration in Tier 2–3 requires adapter swaps rather than rewrites.)* |

---

## 2. System Architecture & Runtime Topology

```text
                        ┌──────────────────────────────────────────────────────┐
                        │            Caddy Reverse Proxy (Auto-TLS)            │
                        │   shop.localhost / shop.<domain>  (Public Store)     │
                        │   ops.localhost  / ops.<domain>   (Staff / Dev Ops)  │
                        └───────────────┬──────────────────────┬───────────────┘
                                        │                      │
             ┌──────────────────────────┘                      └──────────────────────────┐
             ▼                                                                            ▼
┌─────────────────────────────────────────┐                        ┌─────────────────────────────────────────┐
│     shop.* Origin (Public Customer)     │                        │     ops.* Origin (Admin / Mgr / Dev)    │
│  ┌───────────────────────────────────┐  │                        │  ┌───────────────────────────────────┐  │
│  │ customer-web (Static Vite SPA)    │  │                        │  │ admin-dev-web (Static Vite SPA)   │  │
│  │ Zero Admin/Dev JS bundles shipped │  │                        │  │ Zero public storefront bundle     │  │
│  └─────────────────┬─────────────────┘  │                        │  └─────────────────┬─────────────────┘  │
│                    │ /api/store/*       │                        │                    │ /api/ops/*         │
│                    ▼                    │                        │                    ▼                    │
│  ┌───────────────────────────────────┐  │                        │  ┌───────────────────────────────────┐  │
│  │ customer-api (Fastify + BetterAuth│  │                        │  │ admin-dev-api (Fastify+BetterAuth │  │
│  │ Customer Realm · SameSite=Lax)    │  │                        │  │ Staff Realm · SameSite=Strict)    │  │
│  │ /healthz · /readyz · SSE stream   │  │                        │  │ /healthz · /readyz · SSE stream   │  │
│  └────────┬────────────────┬─────────┘  │                        │  └────────┬────────────────┬─────────┘  │
└───────────┼────────────────┼────────────┘                        └───────────┼────────────────┼────────────┘
            │                │                                                 │                │
            │                └──────────────────┐         ┌────────────────────┘                │
            │                                   ▼         ▼                                     │
            │                       ┌─────────────────────────────────┐                         │
            │                       │ Redis 7 Alpine (Authenticated)  │                         │
            │                       │ • Pub/Sub -> SSE (Chat, Bell,   │                         │
            │                       │   Staff Online Presence)        │                         │
            │                       │ • Sliding-Window Rate Limits    │                         │
            │                       │ (127.0.0.1 local · 64MB cap)    │                         │
            │                       └───────────────▲─────────────────┘                         │
            │                                       │                                           │
            │  aus_customer_db_role                 │  aus_ops_db_role & aus_analytics_ro_role  │
            ▼                                       │                                           ▼
┌───────────────────────────────────────────────────┴────────────────────────────────────────────────────────┐
│                              PostgreSQL 16 (Single ACID Primary · 127.0.0.1)                               │
│   Schemas: auth_customer.* | auth_staff.* | commerce.* | ops.* (audit_logs = INSERT/SELECT ONLY via RBAC)  │
└───────────────────────────────────────────────────▲────────────────────────────────────────────────────────┘
                                                    │ aus_worker_db_role (Postgres Advisory Locks)
                                     ┌──────────────┴──────────────────┐
                                     │ worker (Node.js Cron Container) │
                                     │ • 30m unpaid order/stock expiry │
                                     │ • Scheduled flash sales (FR-22) │
                                     │ • Break-glass PII expiry(FR-24) │
                                     │ • Idle session sweep (FR-05)    │
                                     │ • Back-in-stock alerts (FR-21)  │
                                     └──────────────┬──────────────────┘
                                                    │
                    ┌───────────────────────────────┴───────────────────────────────┐
                    ▼                                                               ▼
   ┌─────────────────────────────────┐                             ┌─────────────────────────────────┐
   │ Local Mounted Uploads Volume    │                             │ Local Dev Only: Mailpit SMTP    │
   │ /var/lib/aus/uploads (DIP swap  │                             │ + Sandbox SMS/WA OTP DB Inbox   │
   │ to S3/GCS/R2 at Tier 2–3)       │                             │ (Disabled in Live Prod)         │
   └─────────────────────────────────┘                             └─────────────────────────────────┘
```

### Key Architectural Justifications
1. **Strict Origin & Bundle Isolation (`2B` + `4B`):** `customer-web` (`shop.*`) and `admin-dev-web` (`ops.*`) compile into separate static containers with independent CSP headers, CORS allowlists, and cookie domains. Shoppers never download Admin, Analytics, PII Vault, or Developer code; `ops.*` can later be locked behind VPN/IP allowlists at Caddy without affecting public retail traffic.
2. **Workload Isolation:** Heavy Admin Manager `/admin/analytics` SQL aggregations (`FR-17`), `10,000`-row CSV/PDF report exports (`FR-18`), and Bulk CSV Product Imports (`FR-23`) run inside `admin-dev-api` on a dedicated read-only/ops pool so they never degrade Checkout latency on `customer-api`.
3. **Cloud & Kubernetes Readiness (Tier 2–3 Path):** Zero in-memory sessions (sessions persist in PostgreSQL), structured JSON logs to `stdout`/`stderr`, stateless API containers behind Caddy, and 7 thin DIP adapters allow moving directly to AWS ECS/EKS or GCP Cloud Run/GKE by swapping storage (S3/GCS/R2), Redis (ElastiCache/Memorystore), and Postgres (RDS/Cloud SQL) without rewriting domain logic.

---

## 3. Standardized Repo Layout, Detached Tests & Dev vs. Prod Test Separation

**Hard Directory Invariants:**
- **NO** top-level root `tests/` folder.
- **NO** `*.test.ts` or `*.spec.ts` files inside any `src/` folder.
- Strict separation between **`customer/`** and **`admin-dev/`** across both source trees and detached test trees, sharing cross-cutting contracts strictly via **`shared/`**.

```text
alpha-universal-sneakers/
├── AGENTS.md                              # Plain Markdown, < 90 lines, no YAML frontmatter (Pass 5)
├── CHANGELOG.md                           # SemVer release index (initialized Stage 0B)
├── Makefile                               # Unified shortcuts (dev-up, test-dev, test-prod, test-report)
├── package.json                           # Root pnpm scripts & workspace hooks
├── pnpm-workspace.yaml                    # Workspaces: shared, frontend, backend
├── .gitignore                             # Blocks .env*, keys, docs/THREAT_MODEL.md & all dev test files
├── .dockerignore                          # Mirrors .gitignore + blocks tests/ & docs/ from OCI images
├── .env.example                           # Non-secret template committed to Git
├── .env                                   # Persistent local dummy secrets (GIT-IGNORED)
├── .agents/
│   └── rules/                             # 4 flat scalar-only YAML rule files (Pass 5)
│       ├── frontend-ui.md
│       ├── backend-db.md
│       ├── playwright-e2e.md
│       └── devops-sre.md
├── .github/
│   └── workflows/
│       └── ci.yml                         # Lint/Typecheck -> gitleaks -> test:prod -> Docker+Trivy -> Playwright CI
├── docs/
│   ├── PRD.md                             # Immutable V1.0 Kickoff Baseline (after Stage 2)
│   ├── DESIGN.md                          # Immutable V1.0 Kickoff Baseline (after Stage 2)
│   ├── Architecture.md                    # Immutable V1.0 Kickoff Baseline (after Stage 2)
│   ├── stories.md                         # Immutable V1.0 Kickoff Baseline (after Stage 2)
│   ├── PLAN.md                            # Stage 0B thread-sliced runbook (immutable after Stage 2)
│   ├── ROADMAP_V1_1.md                    # Parked post-launch ideas
│   ├── TEST-REPORT.md                     # Generated in Stage 2B from tracked test:report
│   ├── THREAT_MODEL.md                    # STRICTLY GIT-IGNORED (Checkpoint A & B risk ledger)
│   ├── references/                        # Curated Stage 0C FigCraft visual references (6 files)
│   └── releases/                          # Versioned overrides (v1.0.0-rc.1-uat.md, v1.1.0-*.md)
├── shared/
│   ├── contracts/                         # Shared Zod schemas (catalog, auth, checkout, ops, analytics, audit)
│   ├── fixtures/                          # Deterministic Stage 0C/1 mock data (matching db:seed personas)
│   ├── utils/                             # Integer IDR formatter, DD Mon YYYY (WIB) formatter, two-layer ID rules
│   ├── tests/                             # Detached tracked unit tests for shared/
│   │   └── dev/                           # GIT-IGNORED local scratch tests
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── common/                        # Shared tokens.css, Motion primitives, TypedConfirmCrudModal, Tooltip, API client
│   │   ├── customer/                      # Storefront SPA (index.html, router, layouts, pages, cart/checkout/chat/help)
│   │   └── admin-dev/                     # Staff/Dev SPA (index.html, router, layouts, dashboard, analytics, orders, audit, PII vault)
│   ├── tests/                             # Detached frontend tests (mirrors customer/ vs admin-dev/)
│   │   ├── unit/
│   │   │   ├── common/
│   │   │   ├── customer/
│   │   │   └── admin-dev/
│   │   ├── e2e/
│   │   │   ├── customer/                  # J-01 through J-06 specs
│   │   │   ├── admin-dev/                 # J-07 through J-10 specs
│   │   │   └── security-guards/           # Direct-URL, 5-role RBAC, Anti-IDOR, a11y & LCP specs
│   │   ├── pages/
│   │   │   ├── customer/                  # Customer POM classes (HomePage, CheckoutPage, ChatDrawer...)
│   │   │   └── admin-dev/                 # Staff/Dev POM classes (AdminDashboardPage, AnalyticsPage, DevPiiVaultPage...)
│   │   └── dev/                           # GIT-IGNORED local-only scratch specs
│   ├── vite.customer.config.ts            # Builds dist/customer/ (shop.localhost)
│   ├── vite.admin-dev.config.ts           # Builds dist/admin-dev/ (ops.localhost)
│   ├── playwright.config.ts               # TRACKED prod/CI default config (1440x900 & 390x844, WCAG, LCP)
│   ├── playwright.dev.config.ts           # GIT-IGNORED fast local inner-loop config
│   ├── tsconfig.json
│   └── package.json
├── backend/
│   ├── src/
│   │   ├── common/                        # env.ts (fail-fast Zod), db/ (Drizzle + role pools), redis/, auth/ (Better Auth + Argon2id + crypto), adapters/ (7 DIP), logger.ts
│   │   ├── customer/                      # customer-api server entrypoint, routes (/api/store/*), services (catalog, auth-customer, cart-checkout, orders, reviews, returns, chat, wishlist, privacy)
│   │   ├── admin-dev/                     # admin-dev-api server entrypoint, routes (/api/ops/*), services (auth-staff, dashboard, analytics, reports, products-csv, orders-fulfillment, couriers, coupons, flash-sales, staff-mgmt, pii-vault, fee-config, audit)
│   │   └── worker/                        # worker entrypoint & Postgres advisory-locked cron jobs
│   ├── migrations/                        # Idempotent expand-and-contract SQL migrations (001_init.sql, 002_roles_and_audit.sql, ...)
│   ├── seeds/                             # Deterministic db:seed.ts matching shared/fixtures/
│   ├── tests/                             # Detached backend tests (mirrors customer/ vs admin-dev/ vs worker/)
│   │   ├── unit/
│   │   │   ├── common/
│   │   │   ├── customer/
│   │   │   ├── admin-dev/
│   │   │   └── worker/
│   │   ├── integration/                   # Real Postgres 16 + Redis 7 (NEVER mock DB)
│   │   │   ├── customer/
│   │   │   ├── admin-dev/
│   │   │   ├── worker/
│   │   │   └── rbac-idor/                 # 5-role 4-Case Matrix & PostgreSQL DB-role enforcement tests
│   │   └── dev/                           # GIT-IGNORED local-only scratch tests
│   ├── vitest.config.ts                   # TRACKED prod/CI default config (100% unit + real-DB integration)
│   ├── vitest.dev.config.ts               # GIT-IGNORED fast inner-loop config (changed/targeted modules)
│   ├── tsconfig.json                      # Compiles backend/src/**/*.ts cleanly into backend/dist/
│   ├── tsconfig.test.json                 # Typechecks backend/tests/**/*.ts with noEmit: true
│   └── package.json
└── devops/
    ├── Caddyfile.local                    # shop.localhost & ops.localhost local proxy (HMR + API routing)
    ├── Caddyfile.prod                     # shop.<domain> & ops.<domain> auto-TLS + strict security headers
    ├── compose.local.yaml                 # Fast local backing services only (127.0.0.1, pinned tags, no-new-privileges)
    ├── compose.ci.yaml                    # Full containerized CI stack for Stage 3 /playwright-ci
    ├── compose.prod.yaml                  # Tier 1 single-VPS production stack + healthchecks + resource caps
    ├── docker/
    │   ├── frontend-customer.Dockerfile   # Multi-stage non-root static build for customer-web
    │   ├── frontend-admin-dev.Dockerfile  # Multi-stage non-root static build for admin-dev-web
    │   └── backend.Dockerfile             # Multi-stage non-root Node 26 LTS image (CMD selects customer-api | admin-dev-api | worker)
    └── scripts/
        ├── backup-pg.sh                   # Encrypted pg_dump backup script (Tier 1 off-box RPO <= 24h)
        └── rollback.sh                    # Fast < 2 min previous-tag image rollback helper
```

### Dev vs. Prod-Ready Test & Visibility Contract

| Scope | Git & Docker Visibility | Configs & Paths | Execution Speed & Purpose | Command |
| :--- | :--- | :--- | :--- | :--- |
| **Fast Local Dev Loop (`test:dev`)** | **STRICTLY GIT-IGNORED & DOCKER-IGNORED** *(never pushed to GitHub or baked into OCI images)* | `backend/vitest.dev.config.ts`, `frontend/playwright.dev.config.ts`, `**/tests/dev/`, `**/*.dev.test.ts`, `**/*.dev.spec.ts`, `**/*.local.test.ts`, `**/*.local.spec.ts` | `~5–15s` inner loop against hot-reload Vite (`shop.localhost` / `ops.localhost`) + `devops/compose.local.yaml`; desktop-only, targeted single-spec / `@mock`, `reuseExistingServer: true`, zero Docker rebuilds | `pnpm test:dev` (`pnpm --filter backend test:dev` / `pnpm --filter frontend test:dev`) |
| **Production-Ready Gate (`test:prod` / `test:report` / `test:ci`)** | **TRACKED IN GITHUB** *(clean curated release & CI suites)* | `backend/vitest.config.ts`, `frontend/playwright.config.ts`, `backend/tsconfig.test.json`, `backend/tests/{unit,integration}/`, `frontend/tests/{unit,e2e,pages}/`, `shared/tests/` | `~1–5m` outer gate at Stage 1, 2, 2B, and Stage 3 CI: 100% unit + real Postgres/Redis integration (4-Case Matrix, 0 skips) + dual-viewport (`1440×900` & `390×844`) Playwright E2E, direct-URL/Anti-IDOR, WCAG `axe-core`, and LCP/CLS checks on prod builds or `compose.ci.yaml` | `pnpm test:prod` / `pnpm test:report` |

---

## 4. Database Schema, Least-Privilege RBAC & Indexing (PostgreSQL 16)

All migrations live in `backend/migrations/`, are **idempotent** (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`), and follow **expand-and-contract** backward compatibility so rolling back an app image never fails on dropped columns.

### 4.1 Identifier, Cryptography & Schema Conventions
* **Zero Sequential IDs:** Every entity primary key uses cryptographically random high-entropy IDs (`TEXT` 21-char CSPRNG Base62/ULID-random token or `UUID` v4); public product URLs additionally store a unique pair of CSPRNG 64-bit numeric strings (`public_id_a TEXT`, `public_id_b TEXT` — 19 digits each) implementing the Tokopedia-style URL `/{origin}/{seo_slug}-{public_id_a}-{public_id_b}` (`FR-01`).
* **Field-Level PII Encryption:** Customer phone, street address, map `latitude`/`longitude`, and staff TOTP secrets are encrypted at rest via **AES-256-GCM** (`PII_ENCRYPTION_KEY_HEX`, 32-byte key with version prefix `v1:iv:tag:ciphertext`) alongside keyed **HMAC-SHA256 blind indexes** (`phone_hmac`, `email_hmac`) for exact-match uniqueness checks without decrypting rows.
* **Memory-Hard Hashing:** Passwords, 6-digit Customer PINs, 6-digit OTPs, and TOTP backup codes use **Argon2id** (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`).

### 4.2 Core Idempotent Schema (`001_init.sql`)

```sql
-- Schemas for strict blast-radius & Better Auth realm isolation
CREATE SCHEMA IF NOT EXISTS auth_customer;
CREATE SCHEMA IF NOT EXISTS auth_staff;
CREATE SCHEMA IF NOT EXISTS commerce;
CREATE SCHEMA IF NOT EXISTS ops;

-- =========================================================
-- 1. CUSTOMER AUTH REALM (Better Auth + PIN + Multi-Channel OTP)
-- =========================================================
CREATE TABLE IF NOT EXISTS auth_customer.users (
  id TEXT PRIMARY KEY,                              -- Non-sequential CSPRNG ID
  full_name TEXT NOT NULL,
  email_enc TEXT NOT NULL,                          -- AES-256-GCM encrypted
  email_hmac TEXT NOT NULL UNIQUE,                  -- Keyed HMAC blind index
  email_masked TEXT NOT NULL,                       -- e.g., b***@gmail.com
  phone_enc TEXT NOT NULL,
  phone_hmac TEXT NOT NULL UNIQUE,
  phone_masked TEXT NOT NULL,                       -- e.g., +628****4821
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  terms_version TEXT NOT NULL,
  terms_accepted_at TIMESTAMPTZ NOT NULL,
  theme_preference TEXT NOT NULL DEFAULT 'system' CHECK (theme_preference IN ('light','dark','system')),
  avatar_path TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','anonymized')),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),-- Drives 30-day dormant Email OTP check
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Better Auth customer sessions, accounts, verifications, and passkeys live in auth_customer.*
-- (sessions include device_label, ip_summary, revoked_at, last_step_up_at for FR-04 & FR-07)
CREATE TABLE IF NOT EXISTS auth_customer.sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NOT NULL,
  ip_summary TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,                  -- 7-day sliding window
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_step_up_at TIMESTAMPTZ,                      -- 5-min step-up window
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
  pin_hash TEXT NOT NULL,                           -- Argon2id hash of 6-digit PIN
  failed_attempts INT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TIMESTAMPTZ,                         -- 5 failed -> NOW() + 15m (423 Locked)
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_customer.otp_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES auth_customer.users(id),
  destination_hmac TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  purpose TEXT NOT NULL CHECK (purpose IN ('signup','pin_reset','dormant_verify','step_up','contact_change')),
  code_hash TEXT NOT NULL,                          -- Argon2id hash of 6-digit OTP
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts <= 5),
  expires_at TIMESTAMPTZ NOT NULL,                  -- NOW() + 5m
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Local dev/sandbox SMS & WhatsApp inspection inbox (never populated when NODE_ENV=production live provider)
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
  full_name TEXT NOT NULL,                          -- Shown verbatim on customer chat replies (FR-15)
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,                               -- Argon2id (set during 24h email onboarding)
  role TEXT NOT NULL CHECK (role IN ('ordinary_admin','admin_manager','developer')),
  status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('pending_verification','active','suspended')),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  totp_secret_enc TEXT,                             -- AES-256-GCM encrypted Google Authenticator secret
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  last_totp_step BIGINT,                            -- 30s replay prevention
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
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), -- Idle check: 30m Admin/Mgr, 15m Dev
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  ip_summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_staff.totp_backup_codes (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES auth_staff.staff_accounts(id),
  code_hash TEXT NOT NULL,                          -- Argon2id hash of 8-char backup code
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_staff.onboarding_tokens (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES auth_staff.staff_accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,                  -- 24 hours
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================
-- 3. COMMERCE DOMAIN (Catalog, Variants, Cart, Coupons, Orders, Reviews, Returns, Chat, Help)
-- =========================================================
CREATE TABLE IF NOT EXISTS commerce.products (
  id TEXT PRIMARY KEY,
  public_id_a TEXT NOT NULL,                        -- 19-digit CSPRNG numeric string (Layer 1 URL)
  public_id_b TEXT NOT NULL,                        -- 19-digit CSPRNG numeric string (Layer 1 URL)
  seo_slug TEXT NOT NULL,
  sku_base_code TEXT NOT NULL UNIQUE,               -- Used for TypedConfirmCrudModal token
  name TEXT NOT NULL,
  brand TEXT NOT NULL,
  brand_origin TEXT NOT NULL CHECK (brand_origin IN ('local','imported')),
  gender TEXT NOT NULL CHECK (gender IN ('men','women','unisex','kids')),
  description TEXT NOT NULL,
  weight_grams INT NOT NULL CHECK (weight_grams BETWEEN 100 AND 5000),
  images_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  rating_avg NUMERIC(2,1) NOT NULL DEFAULT 0.0,
  rating_count INT NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,                          -- Soft-delete only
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
  province TEXT NOT NULL,                           -- Standardized Indonesian province (Analytics FR-17)
  city TEXT NOT NULL,
  district TEXT NOT NULL,
  postal_code TEXT NOT NULL CHECK (postal_code ~ '^\d{5}$'),
  street_address_enc TEXT NOT NULL,
  latitude_enc TEXT NOT NULL,                       -- Validated [-11.0, 6.5] pre-encrypt
  longitude_enc TEXT NOT NULL,                      -- Validated [95.0, 141.5] pre-encrypt
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commerce.couriers (
  id TEXT PRIMARY KEY,
  courier_code TEXT NOT NULL UNIQUE,                -- TypedConfirmCrudModal token (e.g., JNE)
  courier_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  tracking_url_template TEXT,                       -- https://...{awb}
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
  code TEXT NOT NULL UNIQUE,                        -- TypedConfirmCrudModal token (e.g., ALPHA10)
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
  order_token TEXT NOT NULL UNIQUE,                 -- Unguessable URL token
  lookup_code TEXT NOT NULL UNIQUE,                 -- Non-sequential human code e.g., AUS-8K4P2M
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id),
  status TEXT NOT NULL CHECK (status IN ('pending_payment','paid','packing','shipped','delivered','cancelled','refunded')),
  payment_channel TEXT NOT NULL CHECK (payment_channel IN ('gopay','ovo','dana','va_bca','va_bni','va_bri','va_mandiri','va_permata','qris','alfamart','indomaret')),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('unpaid','paid','expired','refunded')),
  payment_reference_code TEXT NOT NULL,             -- Sandbox VA / QRIS / OTC code
  payment_expires_at TIMESTAMPTZ NOT NULL,          -- NOW() + 30m
  paid_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  -- Snapshotted IDR financials (immutable after creation)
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
  -- Snapshotted shipping & unmasked order-fulfillment contact details (FR-10)
  courier_name_snapshot TEXT NOT NULL,
  courier_tier_snapshot TEXT NOT NULL,
  tracking_url_template_snapshot TEXT,
  awb_tracking_number TEXT,
  shipping_province TEXT NOT NULL,
  shipping_snapshot_enc TEXT NOT NULL,              -- Encrypted JSON {name, email, phone, address, city, postal, lat, lng}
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
  masked_label TEXT NOT NULL,                       -- e.g., GoPay •••• 4821 (never raw PAN/PIN)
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
  request_code TEXT NOT NULL UNIQUE,                -- TypedConfirmCrudModal token e.g., RET-5N9Q1X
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
  sender_display_name TEXT NOT NULL,                -- Exact staff display name persisted per message (FR-15)
  sender_role_label TEXT,                           -- 'Staff' | 'Manager'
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
  surface TEXT NOT NULL,                            -- 'home' | 'catalog' | 'product_detail' | 'cart_add'
  gender_category TEXT,
  brand_origin TEXT,
  product_id TEXT,
  visitor_session_hash TEXT NOT NULL,               -- Anonymized daily rotating hash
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
  id TEXT PRIMARY KEY,                              -- Singleton key 'active_fee_config'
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
  expires_at TIMESTAMPTZ,                           -- Default +1h single_customer, max +4h full_directory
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
```

### 4.3 Least-Privilege PostgreSQL Roles & Append-Only Audit Enforcement (`002_roles_and_audit.sql`)
* **`aus_migrator_role`:** Used strictly by migration CLI during boot/deploy; never used by running APIs.
* **`aus_customer_db_role` (`customer-api`):** `SELECT/INSERT/UPDATE` on `auth_customer.*` and customer-owned `commerce.*` tables; `SELECT` only on `commerce.products`, `commerce.couriers`, `ops.fee_configurations`; **ZERO permissions on `auth_staff.*`, `ops.pii_breakglass_grants`, or `ops.audit_logs` reads** (`INSERT` only on `ops.audit_logs` for system events if needed).
* **`aus_ops_db_role` (`admin-dev-api`):** Access to `auth_staff.*`, `commerce.*`, `ops.*` (excluding `UPDATE`/`DELETE` on `auth_customer.users` — enforces Developer read-only customer vault at DB level too!).
* **`aus_analytics_ro_role` (`admin-dev-api` analytics pool):** `SELECT` ONLY across `commerce.orders`, `commerce.order_items`, `commerce.products`, `commerce.page_impressions`, `commerce.return_exchange_requests`, `ops.fee_configurations` (statement timeout `5s`).
* **`aus_worker_db_role` (`worker`):** Scoped access to `commerce.orders`, `commerce.product_variants`, `commerce.coupons`, `commerce.flash_sales`, `commerce.back_in_stock_alerts`, `commerce.notifications`, `auth_staff.staff_sessions`, `ops.pii_breakglass_grants`, and `INSERT` on `ops.audit_logs`.
* **DB-Enforced Append-Only Audit Rule:** `REVOKE UPDATE, DELETE, TRUNCATE ON ops.audit_logs FROM PUBLIC, aus_customer_db_role, aus_ops_db_role, aus_analytics_ro_role, aus_worker_db_role;` — even a compromised application server cannot mutate or erase audit history.

### 4.4 Deterministic Seed Personas (`backend/seeds/seed.ts` — Synced 1:1 with `shared/fixtures/`)
Idempotent upsert seeding: `1` Developer (`dev@aus.local`, TOTP-verified), `1` Admin Manager (`manager@aus.local`, TOTP-verified), `2` Ordinary Admins (`staff1@aus.local` TOTP-verified, `staff2@aus.local` pending email/TOTP onboarding), `2` Customers (`budi@aus.local` active with orders across `All`/`On-Going`/`Succeed`/`Cancelled`, chat threads, reviews, and support ticket; `sari@aus.local` dormant `> 30` days for `FR-04` testing), `14` familiar local & imported shoe products across `Men`/`Women`/`Unisex`/`Kids` with EU size variants (`38`–`45`), `4` Indonesian couriers (`JNE`, `SiCepat`, `J&T Express`, `AnterAja`), `3` coupons, default fee config (`11%` PPN exclusive + `Rp 2.500` flat Service Charge), and `30` days of seeded regional orders + page impressions across Indonesian provinces so `/admin/analytics` renders realistically on Day 1.

---

## 5. Shared Contracts, Macro-Boundary DIP Adapters & REST API Matrix

### 5.1 Shared Zod Contracts (`shared/contracts/`)
All FE forms, Stage 1 mocks, and Fastify route validators import identical Zod schemas from `@aus/shared`:

```ts
// shared/contracts/common.ts
import { z } from 'zod';

export const NonSequentialIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,36}$/);
export const PublicProductIdPairSchema = z.object({
  idA: z.string().regex(/^\d{18,20}$/),
  idB: z.string().regex(/^\d{18,20}$/),
});
export const IdrIntSchema = z.number().int().nonnegative();
export const GenderSchema = z.enum(['men', 'women', 'unisex', 'kids']);
export const BrandOriginSchema = z.enum(['local', 'imported']);
export const OtpChannelSchema = z.enum(['email', 'sms', 'whatsapp']);
export const PaymentChannelSchema = z.enum([
  'gopay', 'ovo', 'dana', 'va_bca', 'va_bni', 'va_bri',
  'va_mandiri', 'va_permata', 'qris', 'alfamart', 'indomaret',
]);
export const StaffRoleSchema = z.enum(['ordinary_admin', 'admin_manager', 'developer']);

// shared/contracts/checkout.ts
export const CheckoutSubmitSchema = z.object({
  addressId: NonSequentialIdSchema,
  courierServiceId: NonSequentialIdSchema,
  paymentChannel: PaymentChannelSchema,
  couponCode: z.string().trim().toUpperCase().min(3).max(32).optional(),
  itemNotes: z.record(NonSequentialIdSchema, z.string().max(200)).optional(),
});

// shared/contracts/governance.ts
export const TypedConfirmationHeaderSchema = z.object({
  typedConfirmationToken: z.string().min(2).max(120),
});
export const PiiBreakGlassGrantSchema = z.object({
  grantId: NonSequentialIdSchema,
  scope: z.enum(['single_customer', 'full_directory']),
  durationMinutes: z.number().int().min(15).max(240).default(60),
  typedConfirmationToken: z.literal('GRANT-PII-ACCESS'),
  totpCode: z.string().regex(/^\d{6}$/),
});
```

### 5.2 Macro-Boundary DIP Adapter Plan (Pragmatic SOLID — 7 External Boundaries Only)
Internal domain services stay concrete (zero 1-implementation boilerplate interfaces). Every adapter carries an explicit `// shortcut:` upgrade ceiling:

| External Boundary | Thin Interface | Tier 1 (`$0` V1) Implementation | Tier 2–3 Cloud/K8s Swap | `// shortcut:` Upgrade Ceiling |
| :--- | :--- | :--- | :--- | :--- |
| **1. File Uploads** | `IStorageAdapter` | `LocalDiskStorageAdapter` (MIME + magic-byte check + random UUID filenames) | `S3CompatibleStorageAdapter` (AWS S3 / GCP GCS / Cloudflare R2) | `// shortcut: swap to S3/GCS/R2 when >10GB uploads or >1 API replica` |
| **2. Email & Multi-Channel OTP** | `INotificationDeliveryAdapter` | `MailpitAndSandboxOtpAdapter` (SMTP to Mailpit; SMS/WA logged to `sandbox_otp_inbox`, disabled in live prod) | `ResendTwilioWhatsAppAdapter` (V2 live providers) | `// shortcut: swap to Resend/Postmark + Twilio/Meta WA Cloud API in V2` |
| **3. Indonesian Payments** | `IPaymentGatewayAdapter` | `SandboxIdrPaymentAdapter` (CSPRNG VA/QRIS/OTC generator + idempotent callback) | `MidtransOrXenditLiveAdapter` (V2 live merchant settlement) | `// shortcut: swap to Midtrans Snap/Core or Xendit live keys in V2` |
| **4. Indonesian Couriers** | `IShippingCourierAdapter` | `EditableDbCourierAdapter` (reads Admin-managed `commerce.couriers` & tiers) | `BiteshipOrRajaOngkirAdapter` (V2 live rates & tracking webhooks) | `// shortcut: swap to RajaOngkir/Biteship live courier API in V2` |
| **5. Real-Time Chat, Bell & Presence** | `IRealtimeBrokerAdapter` | `RedisPubSubSseAdapter` (Redis 7 Pub/Sub fanning out to SSE streams across `customer-api` & `admin-dev-api`) | Managed Redis / WebSockets gateway | `// shortcut: point REDIS_URL to ElastiCache/Memorystore at Tier 2–3` |
| **6. Scheduled Jobs** | `IJobSchedulerAdapter` | `AdvisoryLockedCronAdapter` (`node-cron` in `worker` guarded by `pg_try_advisory_lock`) | BullMQ / Cloud Scheduler / K8s CronJob | `// shortcut: migrate to K8s CronJobs or BullMQ at Tier 2–3` |
| **7. Rate Limiting & Lockouts** | `IRateLimitStoreAdapter` | `RedisSlidingWindowAdapter` (IP/OTP/search throttles) + durable PG `pin_credentials` lockout | Managed Redis cluster | `// shortcut: point REDIS_URL to clustered Redis at Tier 2–3` |

### 5.3 REST API Matrix (`/api/store/*` on `customer-api` & `/api/ops/*` on `admin-dev-api`)

| PRD Ref | Method & Route | Service | Auth / RBAC / Anti-IDOR / Rate-Limit Rule | Success | Key Error Codes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `FR-01` | `GET /api/store/catalog`, `GET /api/store/products/:origin/:slug-:idA-:idB` | `customer-api` | Public; IP anti-scraping rate limit (`120/min`); lookup strictly by `(idA, idB)` | `200` | `400`, `404`, `429` |
| `FR-02` | `GET /api/store/search/suggest?q=` | `customer-api` | Public; parameterized FTS; IP rate limit (`60/min`) | `200` | `400`, `429` |
| `FR-03` | `POST /api/store/auth/register`, `POST /api/store/auth/otp/verify`, `POST /api/store/auth/otp/resend` | `customer-api` | Public; `acceptedTerms === true` required; max `5` OTP/hr per phone/email/IP + `60s` cooldown | `201`/`200` | `400`, `409`, `422`, `429` |
| `FR-04` | `POST /api/store/auth/pin/setup`, `POST /api/store/auth/pin/login`, `POST /api/store/auth/passkey/*`, `POST /api/store/auth/dormant/verify` | `customer-api` | Better Auth Customer realm + Argon2id; `5` failed PIN -> `15m` lockout (`423`); `>30d` inactive forces Email OTP | `200` | `401`, `422`, `423`, `429` |
| `FR-07`/`25` | `GET/PATCH /api/store/me/*`, `CRUD /api/store/addresses`, `GET/DELETE /api/store/sessions`, `POST /api/store/privacy/export`, `POST /api/store/privacy/delete` | `customer-api` | Customer only (own records); step-up auth (`<=5m`) for sensitive changes/revoke/delete; `1` export/`24h`; blocks deletion if active orders exist | `200`/`201` | `401`, `403`, `409`, `422`, `429` |
| `FR-08`/`21` | `GET/POST/PATCH/DELETE /api/store/cart/*`, `POST /api/store/coupons/validate`, `CRUD /api/store/wishlist`, `POST /api/store/alerts/back-in-stock` | `customer-api` | Customer only (own cart/wishlist); single non-stackable coupon server validation | `200`/`201` | `401`, `403`, `409`, `422` |
| `FR-09` | `POST /api/store/checkout`, `GET /api/store/pay/:orderToken`, `POST /api/store/pay/:orderToken/simulate` | `customer-api` | Customer only (own order); mandatory `Idempotency-Key`; ACID `SELECT ... FOR UPDATE` `30m` stock hold | `201`/`200` | `401`, `403`, `404`, `409`, `422` |
| `FR-10`/`12`/`13` | `GET /api/store/orders`, `GET /api/store/orders/:orderToken`, `POST /api/store/orders/:orderToken/cancel`, `POST /api/store/reviews`, `POST /api/store/returns` | `customer-api` | Customer only (Anti-IDOR own order); review requires `Delivered`; return/exchange requires `<= 7 days` | `200`/`201` | `401`, `403`, `404`, `409`, `422` |
| `FR-14`/`15`/`26` | `GET /api/store/help/faqs`, `POST /api/store/help/tickets`, `GET/POST /api/store/chats/*`, `GET /api/store/stream` (SSE), `GET/PATCH /api/store/notifications` | `customer-api` | FAQs public; tickets/chats/notifications Customer-owned (Anti-IDOR); chat rate-limited (`30/min`) | `200`/`201` | `401`, `403`, `404`, `422`, `429` |
| `FR-05` | `POST /api/ops/auth/verify-email`, `POST /api/ops/auth/totp/setup`, `POST /api/ops/auth/login`, `POST /api/ops/auth/heartbeat`, `POST /api/ops/auth/logout` | `admin-dev-api` | Better Auth Staff realm (`SameSite=Strict`); `30m` Ordinary/Manager & `15m` Developer idle timeout; TOTP replay block | `200` | `401`, `403`, `422`, `429` |
| `FR-16` | `GET /api/ops/dashboard/overview`, `GET /api/ops/staff/online` | `admin-dev-api` | Overview: Admin & Manager; **`/staff/online`: Manager & Developer ONLY** (`403` Ordinary Admin) | `200` | `401`, `403` |
| `FR-17`/`18` | `GET /api/ops/analytics/*`, `GET /api/ops/reports/preview`, `POST /api/ops/reports/export` | `admin-dev-api` | **Admin Manager & Developer ONLY** (`403` Ordinary Admin); uses `aus_analytics_ro_role`; logs `REPORT_GENERATED` | `200` | `401`, `403`, `422` |
| `FR-10`/`11`/`13`/`19`/`22`/`23` | `CRUD /api/ops/products`, `POST /api/ops/products/bulk-csv`, `GET/PATCH /api/ops/orders/:orderToken`, `GET /api/ops/orders/:orderToken/label`, `CRUD /api/ops/couriers`, `CRUD /api/ops/coupons`, `PATCH /api/ops/returns/:id`, `CRUD /api/ops/flash-sales` | `admin-dev-api` | Ordinary Admin & Manager (Flash Sales: Manager & Dev only); **all writes enforce `typedConfirmationToken`** + audit diff; `GET /orders/:orderToken` unmasks shipping contact & logs `ORDER_PII_VIEWED` | `200`/`201` | `401`, `403`, `404`, `409`, `422` |
| `FR-15`/`26` | `GET/POST /api/ops/chats/*`, `GET /api/ops/stream` (SSE), `GET/PATCH /api/ops/notifications` | `admin-dev-api` | Ordinary Admin & Manager; persists exact `staff.full_name` & role label on every reply | `200`/`201` | `401`, `403`, `404`, `422` |
| `FR-20` | `GET/POST/PATCH /api/ops/staff`, `GET /api/ops/audit/orders`, `GET /api/ops/audit/products` | `admin-dev-api` | **Admin Manager & Developer ONLY** (`403` Ordinary Admin); Manager limited strictly to `ordinary_admin` targets (cannot create/edit `admin_manager` or `developer` -> `403`); enforces `typedConfirmationToken` | `200`/`201` | `401`, `403`, `409`, `422` |
| `FR-20`/`24` | `GET/POST/PATCH /api/ops/dev/admins`, `GET/PATCH /api/ops/dev/fees`, `GET /api/ops/dev/audit`, `GET /api/ops/dev/customers/*`, `POST /api/ops/pii/request`, `POST /api/ops/dev/pii/toggle` | `admin-dev-api` | **Developer ONLY** (except `POST /pii/request` & read-only unlocked `GET /pii/customers` for Admin Manager); **zero edit routes on customer records (`405`)**; PII grant enforces **Triple Confirmation** (Scope + `GRANT-PII-ACCESS` + fresh TOTP) & logs every view | `200`/`201` | `401`, `403`, `404`, `405`, `422` |

### 5.4 Runtime Security & Environment Hygiene (`backend/src/common/env.ts`)
* **Fail-Fast Zod Validation:** Both APIs and `worker` parse every required env var at startup (`DATABASE_URL_*`, `REDIS_URL`, `BETTER_AUTH_SECRET_CUSTOMER`, `BETTER_AUTH_SECRET_STAFF`, `PII_ENCRYPTION_KEY_HEX`, `PII_HMAC_KEY_HEX`, `CORS_ORIGIN_SHOP`, `CORS_ORIGIN_OPS`, `SMTP_HOST`, `UPLOAD_DIR`) and crash immediately with exit code `1` if missing/malformed. **Zero `|| 'dev-secret'` fallbacks permitted.**
* **Zero Client Secret Leakage:** `frontend/` `VITE_*` vars allow strictly public toggles (`VITE_API_BASE_URL`, `VITE_USE_MOCKS`, `VITE_APP_ENV`, `VITE_MAP_TILE_URL`).
* **Structured Log Redaction (Pino):** Automatically redacts `password`, `pin`, `otp`, `totp`, `totpCode`, `secret`, `token`, `authorization`, `cookie`, `set-cookie`, `DATABASE_URL`, `PII_ENCRYPTION_KEY_HEX`, and `email_enc`/`phone_enc` before writing JSON logs to `stdout`.
* **Web Hardening:** Double-submit CSRF token / strict `Origin` verification on all cookie-authenticated mutations; explicit CORS allowlist (`shop.*` for `customer-api`, `ops.*` for `admin-dev-api` — never `*` with credentials); Caddy sets `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and strict CSP (whitelisting OpenStreetMap tile origins strictly on `customer-web` & `admin-dev-web` map views).
* **Zero-Real-Secret Local Dev:** Local development uses throwaway dummy credentials in git-ignored `.env` + `.env.example` + pre-commit `gitleaks`.

---

## 6. Tier-Matched DevOps, Two-Checkpoint Security & Day-2 Operations (Stages 2B–4)

### 6.1 Containers, `.gitignore` & `.dockerignore`
* **Multi-Stage Non-Root Dockerfiles (`devops/docker/*.Dockerfile`):** Build in `node:26-alpine` (pinned digest/minor tag, never `:latest`), copy only compiled `dist/` + production dependencies into a slim non-root runtime user (`USER node`), expose `/healthz` (process liveness) and `/readyz` (Postgres + Redis readiness), and handle `SIGTERM` with a `15-second` graceful HTTP/SSE drain.
* **Strict Runtime-Only Secrets:** Never pass secrets via Dockerfile `ARG` or `ENV` and never hardcode secrets in `devops/`.
* **Mandatory `.gitignore` & `.dockerignore` Blocklist (Locked in Stage 0B Commit #1):**
  `.env*` *(except `!.env.example`)*, `*.pem`, `*.key`, `secrets/`, **`docs/THREAT_MODEL.md`**, **`**/*.dev.config.ts`**, **`**/tests/dev/`**, **`**/*.dev.test.ts`**, **`**/*.dev.spec.ts`**, **`**/*.local.test.ts`**, **`**/*.local.spec.ts`**, `reports/`, `playwright-report/`, `test-results/`, `graphify-out/` *(keep out of Docker images)*.
* **Local vs. CI/Prod Compose Split:**
  * `devops/compose.local.yaml`: Backing services only (`postgres:16-alpine`, `redis:7-alpine` with `--requirepass` & `--maxmemory 64mb`, `axllent/mailpit`, `caddy:2-alpine` with `Caddyfile.local`), **strictly bound to `127.0.0.1`**, pinned image tags, `security_opt: ["no-new-privileges:true"]`.
  * `devops/compose.ci.yaml`: Full 5-container app + Postgres + Redis + Mailpit + Caddy stack for Stage 3 containerized `/playwright-ci`.
  * `devops/compose.prod.yaml`: Tier 1 single-VPS stack with Caddy auto-TLS (`Caddyfile.prod`), host `chmod 600 /etc/aus/.env` runtime injection, restart policies, memory/CPU caps, and mounted `/var/lib/aus/uploads` + `/var/lib/aus/pgdata`.

### 6.2 Two-Checkpoint Security Audit Flow
* **Checkpoint A (Stage 2B / `Thread 2B` — Pre-Stage 3 Application Security Gate):**
  1. Run read-only `/ponytail-audit` + `/graphify` (`graphify-out/GRAPH_REPORT.md`) across `frontend/` and `backend/`.
  2. Classify every module into `High / Medium / Low / Skip` inside **git-ignored `docs/THREAT_MODEL.md`** (`High` = Better Auth realms, Argon2id PIN lockout, multi-channel OTP, TOTP & idle timeouts, 5-role RBAC/Anti-IDOR, Checkout `SELECT ... FOR UPDATE` & Idempotency, PII Break-Glass Triple Confirmation, File Uploads, CSRF/CORS; `Medium` = Cart/Coupons, Reviews, Returns, Chat SSE, CSV bulk import, Reports).
  3. Preview token cost with `advise.cjs`, then run Cloudflare **`security-audit`** strictly on `High` & `Medium` app logic.
  4. Remediate all confirmed `High`/`Medium` findings, add permanent regression tests inside tracked `backend/tests/` or `frontend/tests/e2e/`, log sanitized summaries in `docs/releases/v1.0.0-rc.1-uat.md`, and verify `git check-ignore` on `docs/THREAT_MODEL.md` and all dev test files.
* **Checkpoint B (End of Stage 3 / `Thread 3` — Pre-Stage 4 Infrastructure Security Gate):**
  1. Run deterministic `$0` scans: `gitleaks detect`, `trivy config --severity CRITICAL --exit-code 1 devops/`, `trivy fs --scanners vuln,secret,misconfig --severity CRITICAL --exit-code 1 .`, and `trivy image --scanners vuln,secret,misconfig --severity CRITICAL --exit-code 1` across all 3 built OCI images (`0 CRITICAL` tolerance).
  2. Append `devops/docker/*.Dockerfile`, `Caddyfile.prod`, `compose.prod.yaml`, and `.github/workflows/ci.yml` to git-ignored `docs/THREAT_MODEL.md`, run `advise.cjs`, and execute targeted Cloudflare **`security-audit`** on `High`/`Medium` DevOps/CI surfaces.
  3. Remediate confirmed findings, re-verify Trivy + `gitleaks` + containerized `/playwright-ci` (`frontend/playwright.config.ts`) before entering Stage 4.

### 6.3 CI/CD Pipeline, Rollback (< 2 Min) & Tier 1 Day-2 Operations
* **GitHub Actions (`.github/workflows/ci.yml` -> `ghcr.io`):**
  1. `pnpm lint` + `tsc -p tsconfig.json --noEmit` + `tsc -p backend/tsconfig.test.json --noEmit`
  2. `gitleaks detect` + `git ls-files` guard confirming `docs/THREAT_MODEL.md` and `*.dev.config.ts` / `**/tests/dev/` are never tracked
  3. `pnpm test:prod` (Vitest unit + real Postgres 16/Redis 7 service integration tests)
  4. Build OCI images (`customer-web`, `admin-dev-web`, `customer-api`, `admin-dev-api`, `worker`) + Trivy `CRITICAL` gate
  5. Spin up `devops/compose.ci.yaml` and run `/playwright-ci` (`frontend/playwright.config.ts` dual-viewport `1440×900` & `390×844` + WCAG + LCP)
  6. Push immutable `<git-sha>` and `<semver>` tags to `ghcr.io` on `main` / release tags.
* **Fast Image Rollback (`< 2 min`) & Backup/Restore Drill:**
  * Expand-and-contract migrations guarantee the previous container tag stays schema-compatible. `devops/scripts/rollback.sh <prev-tag>` swaps the pinned image tag in `compose.prod.yaml` (`docker compose pull && docker compose up -d`) and verifies `/readyz` within `< 2 min`.
  * Nightly cron runs `devops/scripts/backup-pg.sh` (`pg_dump -Fc` encrypted off-box; **RPO `<= 24h`**, **RTO `<= 30m`**), verified via a Stage 4 restore drill.
* **Tier 1 Lightweight Alerting:** Uptime check on `https://shop.<domain>/api/store/healthz` & `https://ops.<domain>/api/ops/healthz` plus lightweight error webhook/Sentry free-tier hook on unhandled `5xx` errors (no heavy Prometheus/Grafana stack in V1).

---

## 7. 3-Tier AntiGravity Agent Boundaries

* **Always Do:**
  * Load `/ponytail` (`lite` in Stage 0C, `full` in Stages 1–3), `/better-auth-best-practices`, `/better-auth-security-best-practices`, and `/two-factor-authentication-best-practices` when touching auth, and auto-activated `animate` for Stage 0C Motion components.
  * Apply Pragmatic SOLID strictly at the 7 macro external boundaries (`// shortcut:` tags).
  * Keep all code and detached tests strictly split across `customer/`, `admin-dev/`, `worker/`, and `shared/` (`backend/tests/{unit,integration}/`, `frontend/tests/{unit,e2e,pages}/`, `shared/tests/`).
  * Keep local dev test files (`**/*.dev.config.ts`, `**/tests/dev/`, `**/*.dev.test.ts`, `**/*.dev.spec.ts`, `**/*.local.test.ts`, `**/*.local.spec.ts`) and `docs/THREAT_MODEL.md` strictly git-ignored and docker-ignored.
  * Run fast `pnpm test:dev` during task iteration and full tracked `pnpm test:prod` at every stage exit; enforce zero-flash guards, CSRF/CORS/rate limits, Argon2id/AEAD crypto, and `/graphify` at Stage 2 & 2B exits.
* **Ask First:**
  * Schema or `shared/contracts/` changes, adding new runtime containers beyond the locked Tier 1 set, adding new npm libraries when native Node/browser APIs exist, or upgrading to Tier 2–3 cloud/K8s manifests.
* **Never Do:**
  * Commit `docs/THREAT_MODEL.md` or any local dev test file (`*.dev.config.ts`, `**/tests/dev/`, `*.dev.test.ts`, `*.dev.spec.ts`, `*.local.test.ts`, `*.local.spec.ts`) to GitHub.
  * Edit immutable V1.0 kickoff specs (`PRD.md`, `DESIGN.md`, `Architecture.md`, `stories.md`, `PLAN.md`) after Stage 2 (use `docs/releases/v*.md` instead).
  * Put `*.test.ts`/`*.spec.ts` inside `src/` or create a top-level root `tests/` folder.
  * Run heavy prod Docker builds or full-suite E2E on tiny dev edits, OR skip tracked `pnpm test:prod` at stage exit gates.
  * Put real production secrets in local dev/Git/chat, write hardcoded secret fallbacks (`|| 'dev-secret'`), trust URL params for identity/role/pricing, mock PostgreSQL in integration tests, grant `UPDATE`/`DELETE` on `ops.audit_logs`, or bind local Docker ports to `0.0.0.0`.