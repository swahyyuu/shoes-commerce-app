# Test & Freeze Verification Report — Alpha Universal Sneakers `v1.0.0`

- **Stage:** Stage 2B — Pre-DevOps Code Freeze (`US-024`–`US-026`)
- **Date:** 2026-12-21
- **Branch / Worktree:** `feat/aus-v1-foundation` (`.worktrees/aus-v1-foundation`)
- **Baseline:** Immutable V1.0 kickoff specs (`docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, `docs/PLAN.md` — **0 diffs**).

---

## 1. Automated Suite Summary (Zero Failures, Zero Skips)

| Suite / Command | Result | Passed | Failed | Skipped | Notes |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `pnpm typecheck` (`shared`, `frontend`, `backend` + `tsconfig.test.json`) | PASS | exit `0` | `0` | `0` | Strict TS across app & detached tests |
| `pnpm lint` (`eslint .`) | PASS | exit `0` | `0` | `0` | Zero warnings/errors |
| `pnpm --filter @aus/shared test` | PASS | **18 / 18** (`4` files) | `0` | `0` | `format`, `contracts`, `ids`, `fixtures` |
| `pnpm --filter @aus/frontend test:unit` | PASS | **24 / 24** (`7` files) | `0` | `0` | Guards, drafts, pricing/coupon, URL/map, CSV, PII |
| `pnpm --filter @aus/backend build` | PASS | exit `0` | `0` | `0` | Clean `tsc -p tsconfig.json` emit |
| `pnpm --filter @aus/backend test` (real Postgres 16 + Redis 7 + Mailpit) | PASS | **79 / 79** (`15` files) | `0` | `0` | Includes `003` worker column grant + 4 Checkpoint A regression tests |
| `pnpm test:live` (`@live` Playwright behind Caddy `shop.localhost:8080` / `ops.localhost:8080`) | PASS | **2 / 2** | `0` | `0` | Dormant Email OTP via Mailpit, SSE, cookie isolation, RBAC, CSV/PDF, PII break-glass |
| `pnpm --filter @aus/frontend test:prod` (`@mock` Playwright, `VITE_USE_MOCKS=true`) | PASS | **36 / 36** | `0` | `0` | Both `1440×900` desktop & `390×844` mobile across Light & Dark themes |

- **Total Test Assertions Executed:** **`159 / 159` PASSED** (`0` Failed, `0` Skipped).
- **Test Hygiene Verified:**
  - Top-level root `tests/` directory exists: **`False`**
  - `*.test.ts` / `*.spec.ts` files inside `src/`: **`0`**
  - `.only(` / `.fixme(` / `.skip(` occurrences in tracked tests: **`0`**
  - `frontend/dist/customer/assets/*` forbidden-string scan (live build): **`0` hits** (`17` files scanned)

---

## 2. Core Web Vitals, WCAG 2.1 AA & CDP Memory-Leak Gates

Measured during tracked `frontend/playwright.config.ts` (`quality-gates.spec.ts`):

| Metric / Surface | Desktop (`1440×900`) | Mobile (`390×844`) | Target | Status |
| :--- | :---: | :---: | :---: | :---: |
| `/` Cold / Warm LCP | `780 ms` / `620 ms` | `968 ms` / `576 ms` | `< 2,000 ms` | PASS |
| `/catalog` Cold / Warm LCP | `508 ms` / `468 ms` | `520 ms` / `492 ms` | `< 2,000 ms` | PASS |
| PDP Cold / Warm LCP | `632 ms` / `488 ms` | `468 ms` / `464 ms` | `< 2,000 ms` | PASS |
| CLS (`/`, `/catalog`, PDP — cold & warm) | `0.0000` | `0.0000` | `< 0.05` | PASS |
| `axe-core` WCAG 2.1 AA (Light + Dark, customer & admin-dev) | `0` critical/serious | `0` critical/serious | `0` | PASS |
| `ChatDrawer` CDP Leak Check (`nodes` / `listeners` / `heap`) | `0` / `0` / `+0.45 MB` | `0` / `0` / `+0.51 MB` | Bounded, `0` listeners | PASS |
| `TypedConfirmCrudModal` CDP Leak Check | `-207` / `0` / `+0.54 MB` | `-207` / `0` / `+0.53 MB` | Bounded, `0` listeners | PASS |
| `PiiBreakGlassModal` CDP Leak Check | `0` / `0` / `+0.47 MB` | `0` / `0` / `+0.52 MB` | Bounded, `0` listeners | PASS |

- **Live `AnalyticsPage` Verification (Caddy `ops.localhost:8080`, `VITE_USE_MOCKS=false`):** `11/11` chart panels rendered live Recharts SVGs from `/api/ops/analytics/overview` (`0` empty notices, `0` console/page errors), and simulated `500` outage visibly rendered `Live analytics unavailable` `ApiErrorBanner` with retry.

---

## 3. Timed 5-Role Live UAT Results (`J-01`–`J-10`)

Executed against built `VITE_USE_MOCKS=false` frontends served through Caddy (`http://shop.localhost:8080` and `http://ops.localhost:8080`) with real `customer-api`, `admin-dev-api`, `worker`, Postgres 16, Redis 7, and Mailpit:

| Workflow | Measured Wall-Clock | Target | Evidence |
| :--- | :---: | :---: | :--- |
| Staff login -> Orders -> Full order detail (`ORDER_PII_VIEWED`) -> `Paid -> Packing -> Shipped + AWB` -> Printable shipping label | **`1,665 ms` (`1.67s`)** | `< 60s` | Order `AUS-MC8YYQ`, AWB `JNE-UAT-155798`, label HTTP `200` |
| Manager login -> `/admin/reports` preview + CSV & `pdfkit` PDF export | **`1,456 ms` (`1.46s`)** | `< 60s` | `36` orders, `previewTotalIdr = csvTotalIdr = 38,102,490` (exact integer IDR reconciliation), CSV `4,936 B`, PDF `2,867 B` (`%PDF-`) |
| Named-Admin live SSE chat (`customer` <-> `admin-dev` via Redis Pub/Sub) | **`130 ms`** | `< 3s` | Live SSE `chat_message` received with `senderDisplayName: "Rina Putri"`, `senderRoleLabel: "Manager"` |
| 5-Role RBAC boundaries | Verified | `0` bypasses | `ordinary_admin` `403` on analytics/reports/staff/dev; `admin_manager` `403` on `/dev/fees` & ungranted `/dev/customers`; `developer` `200` GET / `405` PATCH on `/dev/customers` |

> **Operational Seed Note:** Re-run `pnpm db:seed` (and clear `totp:*`/`rl:*` Redis keys on rapid back-to-back runs) before executing `pnpm test:live` or `auth-privacy.test.ts`, because logging in as `sari@aus.local` updates her seeded 45-day dormant `last_active_at` timestamp.

---

## 4. Checkpoint A Security Audit Summary (Sanitized)

Full STRIDE matrix and internal risk tracking live strictly inside **git-ignored `docs/THREAT_MODEL.md`** (never committed).

| Severity | Found | Fixed in `2B.2` | Deferred (Stage 3 / V1.1) | Regression Test Coverage |
| :--- | :---: | :---: | :---: | :--- |
| **Critical** | `0` | `0` | `0` | — |
| **High** | `1` | **`1`** | `0` | `backend/tests/integration/customer/checkout-concurrency.test.ts` |
| **Medium** | `3` | **`3`** | `0` | `orders-reviews-returns.test.ts`, `chat-worker-jobs.test.ts`, `ops-crud.test.ts` |
| **Low / Info** | `4` | **`1`** | `3` | Verified onboarding route fix (`/admin/verify`); Stage 3 tracks `trustProxy: 1`, CSP/header dedup, and `backend.Dockerfile` `@aus/shared` JS compilation |

- **Worker Least Privilege (`003_worker_bis_email_grant.sql`):** Verified in real Postgres (`db-roles.test.ts`) that `aus_worker_db_role` holds strictly `SELECT (id, email_enc, status) ON auth_customer.users` and receives PG `42501` on unselected columns, auth tables, and mutations.
- **OpSec Ignore Verification:** `git check-ignore` exits `0` for `docs/THREAT_MODEL.md`, `backend/vitest.dev.config.ts`, `frontend/playwright.dev.config.ts`, `backend/tests/dev/scratch.dev.test.ts`, `frontend/tests/dev/scratch.local.spec.ts`, and `.env`.
- **`gitleaks detect --source .`:** `0` leaks found across git history.

---

## 5. Secrets & Environment Handoff Table

> Zero real or dummy secret values are printed below. Provision fresh CSPRNG values into host-only `chmod 600` `.env` (Tier 1) or KMS/Vault (Tier 2–3).

| Variable Name | Consumer Service(s) | Local / Prod Expectation | Rotation Trigger |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | All backend services | Local: `development` / Prod: `production` (enables `__Secure-`, `Secure`, HSTS, disables sandbox SMS/WA) | Environment change |
| `APP_ENV` | All backend services | Local: `local` / Prod: `production` (disables `/pay/:orderToken/simulate`) | Environment change |
| `DATABASE_URL_MIGRATOR` | `db:migrate`, `db:seed` | Privileged migrator URL (never exposed to runtime APIs/worker) | Quarterly / role compromise |
| `DATABASE_URL_CUSTOMER` | `customer-api` | `aus_customer_db_role` least-privilege PG URL | Quarterly / incident |
| `DATABASE_URL_OPS` | `admin-dev-api` | `aus_ops_db_role` least-privilege PG URL | Quarterly / incident |
| `DATABASE_URL_ANALYTICS_RO` | `admin-dev-api` | `aus_analytics_ro_role` SELECT-only PG URL (`5s statement_timeout`) | Quarterly / incident |
| `DATABASE_URL_WORKER` | `worker` | `aus_worker_db_role` least-privilege PG URL | Quarterly / incident |
| `REDIS_URL` | `customer-api`, `admin-dev-api`, `worker` | Authenticated `redis://` (local) / TLS `rediss://` (prod) | Quarterly / incident |
| `BETTER_AUTH_SECRET_CUSTOMER` | `customer-api` | `>= 32` chars CSPRNG; distinct from staff & webhook secrets | Semi-annual / incident |
| `BETTER_AUTH_SECRET_STAFF` | `admin-dev-api` | `>= 32` chars CSPRNG; distinct from customer & webhook secrets | Quarterly / staff exit / incident |
| `PAYMENT_WEBHOOK_SECRET` | `customer-api` | `>= 32` chars CSPRNG; swap to gateway webhook key in V2 | Provider rotation / incident |
| `PII_ENCRYPTION_KEY_HEX` | `customer-api`, `admin-dev-api`, `worker` | Exact 64 hex chars (32-byte AES-256-GCM key); distinct from HMAC key | Annual (re-encrypt) / incident |
| `PII_HMAC_KEY_HEX` | `customer-api`, `admin-dev-api` | Exact 64 hex chars (32-byte HMAC blind-index key); distinct from enc key | Annual (re-index) / incident |
| `CORS_ORIGIN_SHOP` | `customer-api`, `worker` | Explicit `https://shop.<domain>` (no wildcards) | Domain change |
| `CORS_ORIGIN_OPS` | `admin-dev-api` | Explicit `https://ops.<domain>` (no wildcards) | Domain change |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` | `customer-api`, `admin-dev-api`, `worker` | Local: Mailpit `127.0.0.1:1025` / Prod: authenticated SMTP relay | Provider change |
| `UPLOAD_DIR` | `customer-api` | Non-public directory outside `frontend/public` | Infra migration |
| `CADDY_HTTP_PORT`, `CUSTOMER_API_PORT`, `ADMIN_DEV_API_PORT` | Local Compose / APIs | Default `8080`, `3001`, `3002` | Topology change |
| `VITE_USE_MOCKS` | `frontend` build-time | `false` for live/prod builds; `true` only for standalone `@mock` suite | Build profile |

---

## 6. Stage 3 Handoff Notes
- **Pre-DevOps Code Freeze:** Declared for `v1.0.0`.
- **Stage 3 Prerequisite:** Ensure `devops/docker/backend.Dockerfile` compiles `@aus/shared` TypeScript sources to JS (or bundles cleanly) so production `customer-api`, `admin-dev-api`, and `worker` containers execute without `tsx`.
