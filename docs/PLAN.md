# Alpha Universal Sneakers — Thread-Sliced Implementation Runbook (`PLAN.md`)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` (native single-thread execution) or `subagent-driven-development` (parallel isolated sub-tasks). Steps use binary checkbox (`- [ ]`) tracking in `docs/stories.md` (and `docs/releases/v*.md` after Stage 2).

**Goal:** Deliver V1.0 of **Alpha Universal Sneakers** — a zero-cost-development Indonesian D2C footwear storefront (`shop.*`) and 5-role operations/governance console (`ops.*`) with strict origin, bundle, RBAC, and detached test isolation.

**Architecture:** Single `pnpm` monorepo (`shared/`, `frontend/`, `backend/`, `devops/`) enforcing strict `customer/` vs. `admin-dev/` separation across source trees and mirrored detached `tests/` folders. Tier 1 runtime deploys 5 stateless containers (`customer-web`, `admin-dev-web`, `customer-api`, `admin-dev-api`, `worker`) + PostgreSQL 16 (least-privilege DB roles, append-only `ops.audit_logs`) + authenticated Redis 7 Alpine (`maxmemory 64mb`) + Caddy reverse proxy.

**Tech Stack:** React 19, Vite, TypeScript, Tailwind CSS v4, React Router v7, TanStack Query, Motion, Recharts, Leaflet (OSM), Node.js 26 LTS (local dev fallback noted in environment report if host runs Node 20), Fastify, Zod, Drizzle ORM, Better Auth (Argon2id, TOTP, Passkeys), `pdfkit`, PostgreSQL 16, Redis 7, Vitest, Playwright, Docker Compose, Caddy, GitHub Actions, `ghcr.io`, `gitleaks`, Trivy.

**Spec Baseline (Immutable after Stage 2):** `docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, `docs/stories.md`, `docs/PLAN.md`

---

## Global Constraints

- **Origin & Bundle Isolation:** `customer-web` (`shop.localhost`) ships zero Admin/Analytics/PII Vault/Developer JS bundles; `admin-dev-web` (`ops.localhost`) serves all staff/dev consoles.
- **Directory & Test Invariants:** Zero top-level root `tests/` folder; zero `*.test.ts`/`*.spec.ts` files inside any `src/` directory; mirror `customer/` vs. `admin-dev/` in `frontend/tests/` and `backend/tests/`.
- **Dev vs. Prod Test Separation:** Local dev test configs/files (`**/*.dev.config.ts`, `**/tests/dev/`, `**/*.dev.test.ts`, `**/*.dev.spec.ts`, `**/*.local.test.ts`, `**/*.local.spec.ts`) and `docs/THREAT_MODEL.md` are strictly git-ignored and docker-ignored.
- **Visual & Formatting Invariants:** Light (`#FFFAF3`, `#FFF2DB`, `#FFE5BF`, `#F62440`, AA `#C41630`) & Warm Obsidian Dark (`#15110F`, `#1E1815`, `#28201C`); zero pure `#000000` / `#FFFFFF` surfaces; `tabular-nums` on all integer-only `Rp` prices/KPIs/timers; strict `DD Mon YYYY` / `DD Mon YYYY, HH:MM WIB` (`Asia/Jakarta`) date formatting; hover/focus/tap `(i)` tooltips on `/admin/analytics` & `/admin/dashboard` KPIs; Motion `transform`/`opacity`-only (`<= 180ms` Ops ceiling, `<MotionConfig reducedMotion="user">`).
- **5-Role RBAC & Confirmation Invariants:** `Visitor`, `Customer`, `Ordinary Admin` (`30m` idle), `Admin Manager` (`30m` idle), `Developer` (`15m` idle); `TypedConfirmCrudModal` + server-verified `typedConfirmationToken` on every privileged CRUD write; 3-step Triple Confirmation (`Scope` + `GRANT-PII-ACCESS` + fresh TOTP) for Manager break-glass read-only Customer PII Vault access; zero Customer PII edit routes (`405`).
- **Zero-Real-Secret & Tier 1 Cost Invariant:** Persistent throwaway dummy `.env`, tracked `.env.example`, fail-fast Zod `env.ts` (zero `|| 'dev-secret'` fallbacks), `gitleaks` pre-commit/CI, local Docker ports bound strictly to `127.0.0.1`, no K8s/Helm/Argo CD/Prometheus/Grafana/S3/MinIO/BullMQ in V1 runtime.
- **Visual Reference Files on Disk (`docs/references/`):** `landing-page.png`, `product-detail.png`, `admin-dashboard.jpg`, `admin-orders-drawer.jpg`, `admin-order-detail-full.png`, `color-palette.png`.

## Review Focus

1. **Product URL Tampering (`FR-01`):** Incrementing trailing digits of `/:origin/:slug-:idA-:idB` by `+1` must return `404 Not Found` and leak zero sibling product data — pinned in `shared/tests/` (ID format/pair validation) and `backend/tests/integration/customer/catalog-search.test.ts`.
2. **Last-Unit Checkout Race (`FR-09`):** Concurrent checkout attempts on `stock_available = 1` must produce exactly `1` HTTP `201` and `1` HTTP `409 Conflict` with `0` negative inventory — pinned in `backend/tests/integration/customer/checkout-concurrency.test.ts`.
3. **30-Day Dormant Account & PIN Lockout (`FR-04`):** Returning customers with `NOW() - last_active_at >= 30 days` must receive a `202` Email OTP double-verification challenge even with a valid PIN; `5` failed PIN attempts lock for `15m` (`423`) — pinned in `backend/tests/integration/customer/auth-privacy.test.ts`.
4. **WIB Midnight Boundary & Date Format (`Policy B`):** Timestamps near `17:00 UTC`–`23:59 UTC` roll over to the next calendar day in `Asia/Jakarta` (`UTC+7`) and must format strictly as `DD Mon YYYY` / `DD Mon YYYY, HH:MM WIB` with zero slash numeric dates — pinned in `shared/tests/format.test.ts` and `backend/tests/integration/admin-dev/analytics-reports.test.ts`.
5. **Typed Confirmation & PII Read-Only Enforcement (`FR-19`, `FR-24`):** Direct API writes omitting or mismatching `typedConfirmationToken` must return `422` with zero DB/audit mutations; any mutation route against `/api/ops/dev/customers/*` must return `403`/`405`; Ordinary Admin hitting Manager routes must return `403` with zero data flash — pinned in `backend/tests/integration/rbac-idor/governance-pii.test.ts` and `frontend/tests/e2e/security-guards/`.

---

## Thread-Sliced Execution Schedule

### Thread `0B` — Workspace Foundation, Detached Test Layout, OpSec & Shared Contracts (`US-001`–`US-003`)

- **Thread ID:** `0B`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `AGENTS.md`
  - `docs/PRD.md`
  - `docs/DESIGN.md`
  - `docs/Architecture.md`
  - `docs/stories.md`
  - `.agents/rules/{frontend-ui.md,backend-db.md,playwright-e2e.md,devops-sre.md}`
- **Active Skills:** `/using-git-worktrees`, `/using-superpowers`, `/ponytail full`, `/brand`, `/design-system`, `/writing-plans`, `/verification-before-completion`, `/ponytail-review`
- **Starter Prompt:**
  > Load `AGENTS.md` and read `docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, and `docs/stories.md`. Execute Stage 0B (`US-001`–`US-003`) in `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`): generate `docs/PLAN.md`, scaffold the pnpm monorepo and detached `customer/` vs. `admin-dev/` test trees, create tracked prod + git-ignored dev configs, lock `.gitignore` & `.dockerignore`, create dummy `.env` + `.env.example`, initialize `CHANGELOG.md` and `gitleaks` hook, implement `shared/{contracts,utils,fixtures,tests}` + `frontend/src/common/styles/tokens.css`, verify checks, and check `[x]` for `US-001`–`US-003`.
- **Binary Exit Gate:**
  - [ ] Worktree `.worktrees/aus-v1-foundation` active on `feat/aus-v1-foundation`; all 4 `.agents/rules/*.md` files valid.
  - [ ] `docs/PLAN.md` written using exact `docs/references/` extensions.
  - [ ] Zero root `tests/` folder and zero `*.test.ts`/`*.spec.ts` files inside any `src/` folder.
  - [ ] `git check-ignore` exits `0` for `.worktrees/`, `docs/THREAT_MODEL.md`, `.env`, `backend/vitest.dev.config.ts`, `frontend/playwright.dev.config.ts`, `backend/tests/dev/scratch.dev.test.ts`, and `frontend/tests/dev/scratch.local.spec.ts`.
  - [ ] `gitleaks detect --no-git` reports `0` leaks.
  - [ ] `pnpm typecheck && pnpm lint && pnpm --filter shared test` exits `0`.
  - [ ] `US-001`–`US-003` checked `[x]` in `docs/stories.md` + `/ponytail-review` complete.

---

### Thread `0C.1` — Full-Page UI Design & Motion Build via `figcraft` (`US-004`–`US-006`)

- **Thread ID:** `0C.1`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/PRD.md`, `docs/DESIGN.md`, `docs/stories.md`, `docs/PLAN.md`
  - `docs/references/landing-page.png`
  - `docs/references/product-detail.png`
  - `docs/references/admin-dashboard.jpg`
  - `docs/references/admin-orders-drawer.jpg`
  - `docs/references/admin-order-detail-full.png`
  - `docs/references/color-palette.png`
  - `frontend/src/common/styles/tokens.css`
  - `shared/fixtures/`
- **Active Skills:** `/ponytail lite`, `figcraft` MCP *(port `7979`)*, `/design`, `/ui-ux-pro-max`, `/ui-styling`, `/animate`, `/banner-design`, `/verification-before-completion`
- **Starter Prompt:**
  > Load `AGENTS.md`, `docs/PRD.md`, `docs/DESIGN.md`, `docs/PLAN.md`, and `docs/stories.md`. Activate `/ponytail lite`, `figcraft` MCP (port `7979`), `/design`, `/ui-ux-pro-max`, `/ui-styling`, `/animate`, and `/banner-design`. Execute `US-004`–`US-006`: build `customer-web` screens using `docs/references/{landing-page.png,product-detail.png,color-palette.png}` and `admin-dev-web` screens using `docs/references/{admin-dashboard.jpg,admin-orders-drawer.jpg,admin-order-detail-full.png,color-palette.png}`. Wire static screens to `shared/fixtures/` with Light/Warm Obsidian Dark zero-flash theme init, `tabular-nums` `Rp`, `DD Mon YYYY` dates, `(i)` info tooltips, `TypedConfirmCrudModal`, 3-step Developer PII modal, all 6 mandatory UI states, and Motion guardrails (`transform`/`opacity` only, `<= 180ms` Ops ceiling, `<MotionConfig reducedMotion="user">`). Keep `customer-web` (`shop.localhost`) and `admin-dev-web` (`ops.localhost`) preview servers running and print clickable URLs.
- **Binary Exit Gate:**
  - [ ] Every `customer-web` and `admin-dev-web` route renders at `1440×900` & `390×844` in Light and Dark themes with all 6 UI states.
  - [ ] Zero rejected reference artifacts (`SOLEVIA`, blue hero, 3D floating bubbles, video preview card, `Upgrade to pro`, restaurant copy, purple/blue admin themes, sequential IDs, slash dates, USD prices).
  - [ ] `pnpm --filter frontend typecheck && pnpm --filter frontend lint` exits `0`.
  - [ ] Both preview servers running with clickable route/state URLs printed; `US-004`–`US-006` checked `[x]` in `docs/stories.md`.

---

### Thread `0C.2` — Anti-Slop Critique, Accessibility Audit & Visual Freeze (`US-007`)

- **Thread ID:** `0C.2`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/DESIGN.md`, `docs/stories.md`, `docs/PLAN.md`
  - Running `customer-web` and `admin-dev-web` previews
- **Active Skills:** `/ponytail lite`, `/impeccable`, `/chrome-devtools`, `/a11y-debugging`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Load `AGENTS.md`, `docs/DESIGN.md`, `docs/PLAN.md`, and `docs/stories.md`. Execute `US-007` (Stage 0C.2 Anti-Slop Gate): run two full passes of `/impeccable critique` and `/impeccable audit` across `1440×900` and `390×844` in Light and Dark themes for both `customer-web` and `admin-dev-web`, remediate every finding, verify WCAG 2.1 AA contrast (including `#C41630` / `#FF5C72`, keyboard `(i)` tooltips, and Checkout confirm fallback) and `CLS < 0.05` via `/chrome-devtools` and `/a11y-debugging`, run `/ponytail-review`, and declare Stage 0C Visual Freeze.
- **Binary Exit Gate:**
  - [ ] Two complete `/impeccable` critique + audit passes remediated.
  - [ ] `0` critical/serious WCAG 2.1 AA violations across Light & Dark themes on both apps.
  - [ ] `CLS < 0.05` verified across skeleton transitions.
  - [ ] `pnpm typecheck && pnpm lint` exits `0`; `US-007` checked `[x]` in `docs/stories.md`.

---

### Thread `1.1` — `customer-web` Routing, Guards, Refresh-Safe Drafts & Mock Adapter (`US-008`)

- **Thread ID:** `1.1`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/PRD.md` (`FR-01`–`FR-04`, `FR-06`–`FR-15`, `FR-21`, `FR-25`, `FR-26`), `docs/DESIGN.md`, `docs/PLAN.md`, `docs/stories.md`
  - `shared/contracts/`, `shared/fixtures/`, `shared/utils/`
- **Active Skills:** `/ponytail full`, `/executing-plans`, `/playwright-frontend`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute `US-008`: wire `customer-web` React Router v7 routes, declarative zero-flash `RequireCustomerAuth` guards, `VITE_USE_MOCKS=true` adapter backed by `shared/fixtures/`, Leaflet OpenStreetMap pinpoint picker, accessible swipe-to-confirm + `Confirm Order` button, named-admin chat drawer, Help & Support FAQ/tickets, Wishlist/Back-in-Stock, Data Export/Deletion UI, and refresh-safe non-sensitive draft persistence (never PIN/OTP/tokens). Add detached unit tests in `frontend/tests/unit/customer/`.
- **Binary Exit Gate:**
  - [ ] `pnpm --filter frontend typecheck && pnpm --filter frontend lint` exits `0`.
  - [ ] `frontend/tests/unit/customer/` passes with `0` failures.
  - [ ] Zero secrets/PINs/OTPs/tokens stored in `localStorage`/`sessionStorage`; preview URLs printed; `US-008` checked `[x]`.

---

### Thread `1.2` — `admin-dev-web` Routing, 3-Tier Staff Guards & Mock Adapter (`US-009`)

- **Thread ID:** `1.2`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/PRD.md` (`FR-05`, `FR-10`–`FR-11`, `FR-13`, `FR-15`–`FR-20`, `FR-22`–`FR-24`, `FR-26`), `docs/DESIGN.md`, `docs/PLAN.md`, `docs/stories.md`
  - `shared/contracts/`, `shared/fixtures/`, `shared/utils/`
- **Active Skills:** `/ponytail full`, `/executing-plans`, `/playwright-frontend`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute `US-009`: wire `admin-dev-web` routes with zero-flash `RequireStaffRole(['ordinary_admin'|'admin_manager'|'developer'])` guards, universal URL-synced category filters, idle-timeout warning simulation (`30m`/`15m`), refresh-safe Add/Edit Product drafts, Bulk CSV dry-run preview, Flash Sale scheduler, `TypedConfirmCrudModal` blocking every CRUD write until exact token match, 3-step Developer PII Break-Glass modal, and Manager active unlock countdown banner. Add detached unit tests in `frontend/tests/unit/admin-dev/`.
- **Binary Exit Gate:**
  - [ ] `pnpm --filter frontend typecheck && pnpm --filter frontend lint` exits `0`.
  - [ ] `frontend/tests/unit/admin-dev/` passes with `0` failures.
  - [ ] Restricted direct URLs (`/admin/analytics`, `/admin/reports`, `/admin/staff`, `/admin/audit/*`, `/dev/*`) render explicit `403` cards with zero data flash; `US-009` checked `[x]`.

---

### Thread `1.3` — Playwright POMs, Guard E2E & Stage 1 Exit Gate (`US-010`–`US-012`)

- **Thread ID:** `1.3`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/PRD.md` Section 4 (`J-01`–`J-10`), `docs/stories.md`, `docs/PLAN.md`
  - `frontend/playwright.config.ts`, `frontend/playwright.dev.config.ts`
- **Active Skills:** `/ponytail full`, `/executing-plans`, `/subagent-driven-development`, `/playwright-core`, `/playwright-pom`, `/a11y-debugging`, `/debug-optimize-lcp`, `/memory-leak-debugging`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute `US-010`–`US-012`: build typed POMs in `frontend/tests/pages/{customer,admin-dev}/` mapped 1:1 to `J-01`–`J-10`, author `@mock` specs in `frontend/tests/e2e/{customer,admin-dev}/` and negative RBAC/bundle-isolation specs in `frontend/tests/e2e/security-guards/`, iterate via `pnpm --filter frontend test:dev`, then build production bundles and run tracked `frontend/playwright.config.ts` across `1440×900` & `390×844` (Light & Dark), verifying `LCP < 2.0s`, `CLS < 0.05`, `0` critical/serious WCAG AA issues, and `0` detached DOM/listener leaks.
- **Binary Exit Gate:**
  - [ ] `customer-web` production build contains `0` Admin/Dev/Analytics/PII JS chunks.
  - [ ] Tracked `frontend/playwright.config.ts` (`@mock` + `security-guards`) passes `100%` across `1440×900` & `390×844` with `0` skips / `0` `.only`.
  - [ ] Storefront desktop `LCP < 2.0s`, `CLS < 0.05`, `0` WCAG AA critical/serious issues, `0` modal/drawer leaks.
  - [ ] `US-010`–`US-012` checked `[x]` in `docs/stories.md`.

---

### Thread `2.1` — Local Backing Stack, Migrations, DB Roles, Crypto & Seed (`US-013`)

- **Thread ID:** `2.1`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/Architecture.md` Sections 4 & 5.2, `docs/stories.md`, `docs/PLAN.md`
  - `shared/contracts/`, `shared/fixtures/`, `shared/utils/`
- **Active Skills:** `/ponytail full`, `/executing-plans`, `/test-driven-development`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute `US-013`: create `devops/compose.local.yaml` (`postgres:16-alpine`, authenticated `redis:7-alpine --requirepass --maxmemory 64mb`, `axllent/mailpit`, `caddy:2-alpine` + `devops/Caddyfile.local`, bound strictly to `127.0.0.1`, pinned tags, `no-new-privileges:true`), `backend/src/common/env.ts` (fail-fast Zod, zero fallbacks), Pino redacted logger, Argon2id + AES-256-GCM + HMAC blind-index crypto, idempotent `backend/migrations/{001_init.sql,002_roles_and_audit.sql}`, `backend/seeds/seed.ts`, and detached real-DB tests in `backend/tests/unit/common/` & `backend/tests/integration/rbac-idor/db-roles.test.ts`.
- **Binary Exit Gate:**
  - [ ] Local backing stack boots healthy on `127.0.0.1` only.
  - [ ] `aus_customer_db_role` denied on `auth_staff.*`; `aus_ops_db_role` denied `UPDATE` on `auth_customer.users`; all app DB roles denied `UPDATE`/`DELETE`/`TRUNCATE` on `ops.audit_logs`.
  - [ ] `pnpm typecheck && pnpm --filter backend test:dev` exits `0`; `US-013` checked `[x]`.

---

### Thread `2.2` — `customer-api` Identity, Catalog, Search & Wishlist (`US-014`–`US-015`)

- **Thread ID:** `2.2`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/PRD.md` (`FR-01`–`FR-04`, `FR-07`, `FR-21`, `FR-25`), `docs/Architecture.md`, `docs/stories.md`, `docs/PLAN.md`
- **Active Skills:** `/ponytail full`, `/executing-plans`, `/test-driven-development`, `/create-auth`, `/better-auth-best-practices`, `/better-auth-security-best-practices`, `/email-and-password-best-practices`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute `US-014`–`US-015`: wire Better Auth Customer realm (`auth_customer.*`, `SameSite=Lax`, Argon2id, Passkeys), `FR-03` multi-channel OTP + mandatory `acceptedTerms`, `FR-04` 6-digit PIN (`5` tries -> `15m` `423`) + `30-day` dormant Email OTP gate, `FR-07`/`FR-25` profile/map address encryption/device revoke/data export (`1/24h`)/guarded anonymizing delete, `FR-01`–`FR-02` catalog/two-layer URL lookup/FTS autocomplete/impressions, and `FR-21` wishlist/back-in-stock alerts. Ship real-DB 4-Case Matrix tests in `backend/tests/integration/customer/{auth-privacy,catalog-search}.test.ts`.
- **Binary Exit Gate:**
  - [ ] 4-Case Matrix tests pass against real Postgres 16 + Redis 7 (including `+1` URL tampering `404`, rate limit `429`, `423` PIN lockout, `202` dormant gate, active-order delete `409`).
  - [ ] `pnpm typecheck && pnpm --filter backend test:dev` exits `0`; `US-014`–`US-015` checked `[x]`.

---

### Thread `2.3` — `customer-api` Checkout Concurrency, Orders, Reviews, Returns & Help (`US-016`–`US-017`)

- **Thread ID:** `2.3`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/PRD.md` (`FR-08`–`FR-10`, `FR-12`–`FR-14`), `docs/Architecture.md`, `docs/stories.md`, `docs/PLAN.md`
- **Active Skills:** `/ponytail full`, `/executing-plans`, `/test-driven-development`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute `US-016`–`US-017`: implement Cart, single non-stackable coupon engine, authoritative integer `IDR` pricing + snapshotting, `Idempotency-Key` deduplication, ACID `SELECT ... FOR UPDATE` `30m` stock hold, `IPaymentGatewayAdapter` sandbox rails (`GoPay`/`OVO`/`DANA`/VA/`QRIS`/`Alfamart`/`Indomaret`), order tracking/cancel/receipt, verified-buyer 5-star reviews, `7-day` returns/size exchanges (magic-byte upload validation via `IStorageAdapter`), and Help FAQ/tickets. Ship 4-Case Matrix real-DB tests in `backend/tests/integration/customer/{checkout-concurrency,orders-reviews-returns}.test.ts`.
- **Binary Exit Gate:**
  - [ ] Concurrent last-unit checkout yields exactly `1` `201` + `1` `409` (`0` negative inventory); duplicate callbacks transition once.
  - [ ] Cross-customer `:orderToken` returns `403`/`404`; unverified review returns `403`; Day-8 return returns `422`.
  - [ ] `pnpm typecheck && pnpm --filter backend test:dev` exits `0`; `US-016`–`US-017` checked `[x]`.

---

### Thread `2.4` — `admin-dev-api` Auth, Ops CRUD, Analytics, Reports & Governance (`US-018`–`US-021`)

- **Thread ID:** `2.4`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/PRD.md` (`FR-05`, `FR-10`–`FR-11`, `FR-13`, `FR-16`–`FR-20`, `FR-22`–`FR-24`), `docs/Architecture.md`, `docs/stories.md`, `docs/PLAN.md`
- **Active Skills:** `/ponytail full`, `/executing-plans`, `/test-driven-development`, `/better-auth-best-practices`, `/better-auth-security-best-practices`, `/two-factor-authentication-best-practices`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute `US-018`–`US-021`: wire Better Auth Staff realm (`auth_staff.*`, `SameSite=Strict`, Argon2id), 24h email verify + TOTP onboarding + 8 backup codes + `30s` replay block + `30m`/`15m` idle timeout + `60s` presence heartbeat; Dashboard Overview + Manager-only `/staff/online`; Product/Variant CRUD, Bulk CSV dry-run/commit, Orders fulfillment + shipping label + quiet `ORDER_PII_VIEWED` audit, Couriers (`IShippingCourierAdapter`), Coupons, Returns/Exchanges, Flash Sales; server-verified `typedConfirmationToken`; Analytics (`aus_analytics_ro_role`) & CSV/`pdfkit` reports (`REPORT_GENERATED`); Manager `/staff` + scoped audits; Developer `/dev/admins`, `/dev/fees` (`CONFIRM-FEES`), `/dev/audit`, read-only `/dev/customers/*` (`405` writes), and Triple-Confirmation PII Break-Glass toggle. Ship 4-Case Matrix real-DB tests across `admin-dev/` and `rbac-idor/`.
- **Binary Exit Gate:**
  - [ ] Missing/mismatched `typedConfirmationToken` returns `422` with zero writes; Ordinary Admin gets `403` on Manager/Dev routes; Manager gets `403` targeting peer/Dev accounts; customer PII mutations return `405`.
  - [ ] Exported report totals reconcile `100%` with snapshotted DB orders.
  - [ ] `pnpm typecheck && pnpm --filter backend test:dev` exits `0`; `US-018`–`US-021` checked `[x]`.

---

### Thread `2.5` — Chat/Notifications SSE, `worker` Crons & Stage 2 Exit Gate (`US-022`–`US-023`)

- **Thread ID:** `2.5`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/PRD.md` (`FR-15`, `FR-26`), `docs/Architecture.md`, `docs/stories.md`, `docs/PLAN.md`
- **Active Skills:** `/ponytail full`, `/executing-plans`, `/test-driven-development`, `/playwright-qa`, `/cookie-debugging`, `/graphify`, `/ponytail-audit`, `/ponytail-debt`, `/requesting-code-review`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute `US-022`–`US-023`: implement `IRealtimeBrokerAdapter` (Redis 7 Pub/Sub -> SSE) for named-admin chat (`sender_display_name` + role per bubble), Notification Bell, and security sandbox emails; implement `worker` (`IJobSchedulerAdapter` + `pg_try_advisory_lock`) for 30m unpaid order expiry, flash sales, PII grant expiry, idle session sweep, and back-in-stock alerts; flip `VITE_USE_MOCKS=false`, verify cookies/CSRF/SSE with `/cookie-debugging`, run full tracked `pnpm test:prod`, generate `/graphify` report, run `/ponytail-audit`, `/ponytail-debt`, and `/requesting-code-review`, then permanently lock V1.0 kickoff docs.
- **Binary Exit Gate:**
  - [ ] `backend/tests/integration/worker/chat-worker-jobs.test.ts` passes cleanly.
  - [ ] `pnpm test:prod` (live FE + BE + Postgres 16 + Redis 7, `1440×900` & `390×844`) exits `0` with `0` failures & `0` skips.
  - [ ] `graphify-out/GRAPH_REPORT.md` generated; `/ponytail-audit` & `/ponytail-debt` resolved.
  - [ ] `US-022`–`US-023` checked `[x]`; kickoff specs locked immutable.

---

### Thread `2B` — Local UAT, Checkpoint A App Security & Freeze Package (`US-024`–`US-026`)

- **Thread ID:** `2B`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `graphify-out/GRAPH_REPORT.md`, `CHANGELOG.md`, `docs/stories.md`, `docs/PLAN.md`
  - Live local stack (`USE_MOCKS=false` + `devops/compose.local.yaml`)
- **Active Skills:** `/ponytail full`, `/systematic-debugging`, `/test-driven-development`, `/playwright-qa`, `/ponytail-audit`, `/graphify`, `/security-audit`, `/requesting-code-review`, `/receiving-code-review`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute Stage 2B (`US-024`–`US-026`): run live 5-role UAT (`J-01`–`J-10`) verifying AWB fulfillment + CSV/PDF export in `< 60s`; record fixes/addenda strictly in `docs/releases/v1.0.0-rc.1-uat.md` (never edit immutable kickoff specs); build git-ignored `docs/THREAT_MODEL.md` via `/ponytail-audit` + `/graphify`, preview cost (`advise.cjs`), run Cloudflare `/security-audit` on `High`/`Medium` app logic, patch with tracked regression tests; run `pnpm test:report` to emit `docs/TEST-REPORT.md`, run `gitleaks detect`, emit Secrets & Env Handoff Audit table, and update `CHANGELOG.md` `[1.0.0]`.
- **Binary Exit Gate:**
  - [ ] `100%` of confirmed Checkpoint A `High`/`Medium` findings patched with permanent tracked regression tests.
  - [ ] `docs/TEST-REPORT.md` shows `0` Failed, `0` Skipped, `0` Missing, `0` tests inside `src/` or root `tests/`.
  - [ ] `git check-ignore` passes for `docs/THREAT_MODEL.md` and all dev test patterns; `gitleaks detect` reports `0` leaks.
  - [ ] `US-024`–`US-026` checked `[x]` in `docs/stories.md`.

---

### Thread `3` — Tier 1 DevOps, CI/CD (`ghcr.io`), `/playwright-ci` & Checkpoint B Infra Security (`US-027`–`US-029`)

- **Thread ID:** `3`
- **Branch / Worktree:** `.worktrees/aus-v1-foundation` (`feat/aus-v1-foundation`)
- **Exact Inputs / Attachments:**
  - `docs/Architecture.md` Section 6, `docs/TEST-REPORT.md`, `docs/releases/v1.0.0-rc.1-uat.md`, `docs/THREAT_MODEL.md` (local git-ignored), `.agents/rules/devops-sre.md`
- **Active Skills:** `/ponytail full`, `/executing-plans`, `/playwright-ci`, `/security-audit`, `/troubleshooting`, `/ponytail-gain`, `/ponytail-review`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute Stage 3 (`US-027`–`US-029`): author multi-stage non-root Dockerfiles (`frontend-customer`, `frontend-admin-dev`, `backend`), `devops/compose.ci.yaml`, `devops/compose.prod.yaml`, `devops/Caddyfile.prod`, `devops/scripts/{backup-pg.sh,rollback.sh}`, and `.github/workflows/ci.yml` (`ghcr.io`). Run `gitleaks detect` + `trivy config/fs/image --severity CRITICAL --exit-code 1`, append DevOps surfaces to git-ignored `docs/THREAT_MODEL.md`, run targeted Cloudflare `/security-audit` (`advise.cjs`) on `High`/`Medium` DevOps/CI files, remediate, verify containerized `/playwright-ci`, and run `/ponytail-gain`.
- **Binary Exit Gate:**
  - [ ] All 3 built OCI images contain `0` test/secret files and run as non-root `USER node`.
  - [ ] `gitleaks detect` & Trivy (`config`, `fs`, `image`) report `0 CRITICAL` findings.
  - [ ] GitHub Actions CI passes green including `git ls-files` OpSec guard, `pnpm test:prod`, Trivy, and `/playwright-ci`.
  - [ ] `US-027`–`US-029` checked `[x]` in `docs/stories.md`.

---

### Thread `4` — Production Cutover, Rollback Drill, Live `@smoke` & Release Closure (`US-030`–`US-031`)

- **Thread ID:** `4`
- **Branch / Worktree:** Release branch -> `master`
- **Exact Inputs / Attachments:**
  - `devops/compose.prod.yaml`, `devops/Caddyfile.prod`, `devops/scripts/{backup-pg.sh,rollback.sh}`, `CHANGELOG.md`
  - Human-entered host-only `chmod 600 /etc/aus/.env` (never committed or pasted in chat)
- **Active Skills:** `/playwright-cli`, `/troubleshooting`, `/finishing-a-development-branch`, `/verification-before-completion`
- **Starter Prompt:**
  > Execute Stage 4 (`US-030`–`US-031`): deploy `devops/compose.prod.yaml` + Caddy auto-TLS, run expand-and-contract migrations, verify `/healthz` & `/readyz` `200`, execute timed `< 2 min` rollback drill (`rollback.sh`) and off-box `backup-pg.sh` restore drill, confirm uptime & `5xx` webhook alerts, run live `/playwright-cli` `@smoke` checks across `https://shop.<domain>` and `https://ops.<domain>`, finalize `CHANGELOG.md`, tag `v1.0.0`, and close the release branch.
- **Binary Exit Gate:**
  - [ ] Rollback drill restores `/readyz` `200` in `< 2 minutes`; restore drill passes (`RPO <= 24h`, `RTO <= 30m`).
  - [ ] Live `@smoke` checks pass with HTTPS, security headers, and `0` console/`5xx` errors.
  - [ ] `git ls-files` confirms zero secret/threat-model/dev-test files; `v1.0.0` tagged; `US-030`–`US-031` checked `[x]`.
