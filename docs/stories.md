# V1.0 Kickoff Binary Verification Ledger (Stories): Alpha Universal Sneakers

- **Status:** Locked V1.0 Kickoff Baseline (Immutable after Stage 2)
- **Version:** 1.0.0
- **Linked Specs:** `docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, `docs/PLAN.md`, `docs/releases/`, `CHANGELOG.md`
- **Rule:** Every `[ ]` item is strictly binary. Check `[x]` only when every command, assertion, and browser/API verification passes. Stage 2B UAT discoveries and post-launch changes belong strictly in separate `docs/releases/v*.md` files indexed in root `CHANGELOG.md`.

---

## Stage 0B — Workspace, Detached Dev/Prod Test Layout, Security & OpSec Ignores, Tokens & `PLAN.md` (`Thread 0B`)

**Active AntiGravity Skills:** `/using-git-worktrees`, `/using-superpowers`, `/ponytail full`, `/brand`, `/design-system`, `/writing-plans`, `/verification-before-completion`

### `US-001` — Monorepo Workspace, Rule Verification & Detached `customer/` vs. `admin-dev/` Test Layout
- [x] Create an isolated git worktree (`feat/aus-v1-foundation`) and verify all 4 flat `.agents/rules/*.md` files (`frontend-ui.md`, `backend-db.md`, `playwright-e2e.md`, `devops-sre.md`) load in AntiGravity with `0` frontmatter/red rule-load errors.
- [x] Scaffold `pnpm-workspace.yaml` with `shared/`, `frontend/`, `backend/`, `devops/`, and `docs/releases/`, keeping `customer/` and `admin-dev/` strictly separated across `frontend/src/{common,customer,admin-dev}/`, `backend/src/{common,customer,admin-dev,worker}/`, `frontend/tests/{unit,e2e,pages}/{customer,admin-dev}/`, and `backend/tests/{unit,integration}/{customer,admin-dev,worker,rbac-idor}/`.
- [x] Confirm **zero** top-level root `tests/` directory exists and **zero** `*.test.ts`/`*.spec.ts` files exist inside any `src/` folder.
- [x] Create tracked prod-ready test configs (`backend/vitest.config.ts`, `frontend/playwright.config.ts`, `backend/tsconfig.json`, `backend/tsconfig.test.json`) and local-only git-ignored fast dev test configs (`backend/vitest.dev.config.ts`, `frontend/playwright.dev.config.ts`) plus root `package.json` & `Makefile` scripts (`test:dev`, `test:prod`, `test:report`).
- [x] Verify `pnpm typecheck` (including `tsc -p backend/tsconfig.test.json --noEmit`) and `pnpm lint` exit with code `0`.

### `US-002` — Commit #1 OpSec Ignores, Zero-Real-Secret Dummy `.env`, `CHANGELOG.md` & `gitleaks` Hook
- [x] Lock `.gitignore` and `.dockerignore` in Commit #1 to block `.env*` *(except `!.env.example`)*, `*.pem`, `*.key`, `secrets/`, `docs/THREAT_MODEL.md`, `**/*.dev.config.ts`, `**/tests/dev/`, `**/*.dev.test.ts`, `**/*.dev.spec.ts`, `**/*.local.test.ts`, `**/*.local.spec.ts`, `reports/`, `playwright-report/`, `test-results/`, and `graphify-out/` (in `.dockerignore`).
- [x] Create persistent throwaway dummy `.env` (git-ignored) and non-secret `.env.example` (tracked), initialize root `CHANGELOG.md` (`[Unreleased]`) and `docs/releases/.gitkeep`, and install the local `gitleaks` pre-commit hook.
- [x] Verify `git check-ignore docs/THREAT_MODEL.md backend/vitest.dev.config.ts frontend/playwright.dev.config.ts backend/tests/dev/scratch.dev.test.ts frontend/tests/dev/scratch.local.spec.ts .env` exits `0` for every path and `gitleaks detect --no-git` reports `0` leaks.

### `US-003` — Shared Contracts, Design Tokens Seed, Deterministic Fixtures & Thread-Sliced `docs/PLAN.md`
- [x] Implement `shared/contracts/` Zod schemas, `shared/utils/` (`formatIdr`, `formatDateWib` strictly outputting `DD Mon YYYY` / `DD Mon YYYY, HH:MM WIB`, and two-layer ID helpers), and `shared/fixtures/` matching the 5-role seed personas (`1` Dev, `1` Admin Manager, `2` Ordinary Admins, `2` Customers, `14` local/imported shoes, `4` Indonesian couriers, `3` coupons, 30-day provincial analytics series) with detached unit tests in `shared/tests/` passing via `pnpm --filter shared test`.
- [x] Seed `frontend/src/common/styles/tokens.css` implementing Light (`#FFFAF3`, `#FFF2DB`, `#FFE5BF`, `#F62440`, AA `#C41630`) and Warm Obsidian Dark (`#15110F`, `#1E1815`, `#28201C`) CSS custom properties, typography (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono` with `tabular-nums`), and Motion duration/easing tokens from `docs/DESIGN.md`.
- [x] Generate thread-sliced `docs/PLAN.md` (every thread block specifying Thread ID, exact inputs/attachments, starter prompt + active skills, and binary exit gate) and confirm zero lint/typecheck errors.

---

## Stage 0C — Full-Page UI Design & Anti-Slop Gate (`Threads 0C.1 & 0C.2`)

**Active AntiGravity Skills:**
- **Thread 0C.1 (UI Build):** `/ponytail lite`, `/design`, `/ui-ux-pro-max`, `/ui-styling`, `/animate`, `/banner-design`, `/verification-before-completion`
- **Thread 0C.2 (Anti-Slop Gate):** `/ponytail lite`, `/impeccable`, `/chrome-devtools`, `/a11y-debugging`, `/ponytail-review`, `/verification-before-completion`

### `US-004` — `customer-web` Full-Page Design & Component Build (`docs/references/`)
- [x] Use `docs/PRD.md`, `docs/DESIGN.md`, and `docs/references/{landing-page.jpg,product-detail.jpg,color-palette.png}` to build all `customer-web` routes (`/`, `/catalog`, `/search`, `/:origin/:slug-:idA-:idB`, `/register`, `/login`, `/verify-otp`, `/cart`, `/checkout`, `/pay/:orderToken`, `/orders`, `/orders/:orderToken`, `/settings/*`, `/help`, `/chat`, `/wishlist`) across `1440×900` and `390×844`.
- [x] Implement the adaptive frosted-to-solid floating pill navbar (`AUS` mark, quick-complete search, bell, wishlist, cart, theme toggle, mobile slide-over drawer), 4-column footer with monochrome Indonesian payment/courier badges, `1:1` clean studio product cards, hybrid Product Detail stage + sticky size/buy rail, quiet bottom-right `Chat Staff` pill (hidden on `/checkout` & `/pay/*`), Checkout swipe-to-confirm track + adjacent accessible `Confirm Order` button, and all **6 mandatory UI states** (`Populated`, fixed-height `Loading` skeletons, `Empty` sneaker-line SVGs, `Validation Error`, `API Error`, `Permission Guard`).
- [x] Verify zero rejected reference widgets exist (`SOLEVIA` branding, blue hero, floating 3D glossy bubbles, preview video card, USD prices, slash dates) and `pnpm --filter frontend typecheck && pnpm --filter frontend lint` exits `0`.

### `US-005` — `admin-dev-web` Full-Page Design, Tooltips & Governance Modals (`docs/references/`)
- [x] Use `docs/PRD.md`, `docs/DESIGN.md`, and `docs/references/{admin-dashboard.jpg,admin-orders-drawer.jpg,admin-order-detail-full.png,color-palette.png}` to build all `admin-dev-web` routes (`/admin/login`, `/admin/verify`, `/admin/totp-setup`, `/admin/dashboard`, `/admin/orders`, `/admin/orders/:orderToken`, `/admin/products`, `/admin/returns`, `/admin/coupons`, `/admin/couriers`, `/admin/chats`, `/admin/flash-sales`, `/admin/analytics`, `/admin/reports`, `/admin/staff`, `/admin/audit/orders`, `/admin/audit/products`, `/dev/admins`, `/dev/fees`, `/dev/customers`, `/dev/audit`) across `1440×900` and `390×844`.
- [x] Implement the Order Status Quick-Tracker dropdown + Manager-only Online Staff right rail, hybrid `/admin/orders` slide-over drawer + `Open Full Order →` 2-column detail page, all 10 chart panels on `/admin/analytics` paired with hover/focus/tap **`(i)` info tooltips** (and on `/admin/dashboard` KPI cards), placeholder-filled Add/Edit Product form, tiered-risk `TypedConfirmCrudModal`, 3-step Developer PII Break-Glass modal + Manager active unlock countdown banner, `2px` Crimson top bar + `DEV GOVERNANCE` badge on `/dev/*`, Light/Dark theme parity, and all **6 mandatory UI states**.
- [x] Verify zero rejected reference widgets exist (`Upgrade to pro`, restaurant/POS copy, purple/blue themes, Shopify nav items, sequential IDs, `9/10` staff score) and `pnpm --filter frontend typecheck && pnpm --filter frontend lint` exits `0`.

### `US-006` — Static Fixture Wiring, Motion Contract & Formatting Invariants
- [x] Wire `customer-web` and `admin-dev-web` static screens to `shared/fixtures/` with Motion (`motion` + `/animate`) strictly honoring `transform`/`opacity`-only animation, `120ms`/`180ms` Ops ceiling/`200ms`/`280ms` tokens, `<MotionConfig reducedMotion="user">`, and static high-frequency Ops tables.
- [x] Verify in browser DevTools that Light and Warm Obsidian Dark themes initialize with zero flash-of-wrong-theme, every `Rp` value and KPI uses `tabular-nums`, and every visible date renders as `DD Mon YYYY` (never `DD/MM/YYYY` or `MM/DD/YYYY`).

### `US-007` — Stage 0C.2 Anti-Slop Critique, Accessibility Audit & Visual Freeze
- [x] Run two full passes of `/impeccable critique` and `/impeccable audit` across desktop (`1440×900`) and mobile (`390×844`) for both Light and Dark themes across `customer-web` and `admin-dev-web`, remediating every finding.
- [x] Run `/chrome-devtools` and `/a11y-debugging` confirming `0` critical/serious WCAG 2.1 AA violations (including `#C41630` / `#FF5C72` contrast checks and keyboard-operable `(i)` tooltips + Checkout confirm fallback) and `CLS < 0.05` across skeletons -> **Declare Stage 0C Visual Freeze**.

---

## Stage 1 — Frontend Wiring, Route Guards & Live Local Preview (`Thread 1.x`)

**Active AntiGravity Skills:** `/ponytail full`, `/executing-plans`, `/subagent-driven-development`, `/playwright-core`, `/playwright-pom`, `/playwright-frontend`, `/a11y-debugging`, `/debug-optimize-lcp`, `/memory-leak-debugging`, `/ponytail-review`, `/verification-before-completion`

### `US-008` — `customer-web` Routing, Zero-Flash Guards, Refresh-Safe Drafts & Mock Adapter (`J-01`–`J-06`)
- [x] Implement declarative zero-flash `RequireCustomerAuth` guards, `VITE_USE_MOCKS=true` client adapter backed by `shared/fixtures/`, and refresh-safe non-sensitive draft persistence (cart, item notes, checkout address/courier/coupon, search/filter URL query params, chat composer draft — never storing PIN/OTP/tokens).
- [x] Wire complete mock interactions for `FR-01`–`FR-04`, `FR-06`–`FR-15`, `FR-21`, `FR-25`, and `FR-26` (including Leaflet OpenStreetMap pinpointing, swipe-to-confirm + button fallback, named-admin chat bubbles, Help & Support FAQ/tickets, Wishlist/Back-in-Stock, and Data Export/Deletion UI).
- [x] Verify `pnpm --filter frontend typecheck`, `pnpm --filter frontend lint`, and detached unit tests in `frontend/tests/unit/customer/` pass (`0` errors).

### `US-009` — `admin-dev-web` Routing, 3-Tier Staff Zero-Flash Guards, Universal Filters & Mock Adapter (`J-07`–`J-10`)
- [x] Implement declarative zero-flash `RequireStaffRole(['ordinary_admin'|'admin_manager'|'developer'])` guards hiding restricted navigation and blocking direct URLs (`/admin/analytics`, `/admin/reports`, `/admin/staff`, `/admin/audit/*`, `/dev/*`) with explicit `403` cards, plus idle-timeout warning modal simulation and refresh-safe Add/Edit Product drafts.
- [x] Wire complete mock interactions for `FR-05`, `FR-10`–`FR-11`, `FR-13`, `FR-15`–`FR-20`, `FR-22`–`FR-24`, and `FR-26`, enforcing `TypedConfirmCrudModal` on every Admin/Manager/Developer CRUD action (verifying zero mutating calls fire until exact token matches) and the 3-step Developer PII Break-Glass modal.
- [x] Verify `pnpm --filter frontend typecheck`, `pnpm --filter frontend lint`, and detached unit tests in `frontend/tests/unit/admin-dev/` pass (`0` errors).

### `US-010` — Playwright POM Architecture & Fast Local Dev Verification (`test:dev`)
- [x] Build typed Page Object Models in `frontend/tests/pages/customer/` and `frontend/tests/pages/admin-dev/` mapped 1:1 to `J-01`–`J-10` using stable `data-testid` selectors.
- [x] Author `@mock` specs in `frontend/tests/e2e/customer/` and `frontend/tests/e2e/admin-dev/` (zero `test.skip`, `test.fixme`, or `.only`) and iterate fast using git-ignored `frontend/playwright.dev.config.ts` (`pnpm --filter frontend test:dev`).
- [x] Keep both local preview servers running and print clickable route, state-toggle, and protected guard-test URLs for manual inspection.

### `US-011` — Direct-URL, 5-Role RBAC & Bundle Isolation Negative Guard E2E Suite
- [x] Write tracked negative security E2E specs in `frontend/tests/e2e/security-guards/` proving: Visitor visiting `/cart`, `/checkout`, `/orders`, `/settings` redirects to `/login` with zero protected flash; Customer visiting `/admin/*` or `/dev/*` sees `403`; Ordinary Admin directly visiting `/admin/analytics`, `/admin/reports`, `/admin/staff`, `/admin/audit/orders`, `/admin/audit/products`, or `/dev/*` sees `403` with zero privileged data flash; Admin Manager directly visiting `/dev/*` sees `403`; and `customer-web` production build ships `0` Admin/Dev JS chunks.
- [x] Confirm all specs in `frontend/tests/e2e/security-guards/` pass via `playwright.config.ts`.

### `US-012` — Stage 1 Exit Gate: Production Preview Parity, LCP/CLS, WCAG AA & Memory-Leak Check
- [x] Build both production bundles (`vite.customer.config.ts` & `vite.admin-dev.config.ts`) and run tracked `frontend/playwright.config.ts` (`@mock` + `security-guards`) across **both `1440×900` and `390×844`** in Light and Dark themes (`0` failures, `0` skips).
- [x] Verify via `/debug-optimize-lcp`, `/a11y-debugging`, and `/memory-leak-debugging` against production preview builds: Storefront desktop `LCP < 2.0s`, `CLS < 0.05`, `0` critical/serious `axe-core` WCAG 2.1 AA violations, and `0` detached DOM/listener leaks across modal/drawer open-close cycles.

---

## Stage 2 — Backend, Atomic 1:1 Detached Tests & Live Wiring (`Thread 2.x`)

**Active AntiGravity Skills:** `/ponytail full`, `/executing-plans`, `/test-driven-development`, `/create-auth`, `/better-auth-best-practices`, `/better-auth-security-best-practices`, `/two-factor-authentication-best-practices`, `/email-and-password-best-practices`, `/playwright-qa`, `/cookie-debugging`, `/graphify`, `/ponytail-audit`, `/ponytail-debt`, `/requesting-code-review`, `/ponytail-review`, `/verification-before-completion`

### `US-013` — Local Backing Stack, Idempotent Migrations, Least-Privilege PG Roles, Crypto & Seed
- [x] Create `devops/compose.local.yaml` (`postgres:16-alpine`, authenticated `redis:7-alpine` with `--requirepass` & `--maxmemory 64mb`, `axllent/mailpit`, `caddy:2-alpine` with `Caddyfile.local` serving `shop.localhost` & `ops.localhost`) strictly bound to `127.0.0.1`, pinned image tags, and `no-new-privileges:true`.
- [x] Implement fail-fast Zod `backend/src/common/env.ts` (zero secret fallbacks), Pino redacted JSON logger, CSPRNG non-sequential ID + 19-digit `(idA, idB)` generators, Argon2id + AES-256-GCM + HMAC blind-index utilities, and idempotent migrations `001_init.sql` & `002_roles_and_audit.sql` (least-privilege DB roles `aus_customer_db_role`, `aus_ops_db_role`, `aus_analytics_ro_role`, `aus_worker_db_role` + `REVOKE UPDATE, DELETE, TRUNCATE ON ops.audit_logs`).
- [x] Implement idempotent `backend/seeds/seed.ts` matching `shared/fixtures/` and verify detached tests in `backend/tests/unit/common/` & `backend/tests/integration/rbac-idor/db-roles.test.ts` prove `aus_customer_db_role` cannot query `auth_staff.*`, `aus_ops_db_role` cannot `UPDATE` `auth_customer.users`, and **no** app DB role can `UPDATE`/`DELETE` `ops.audit_logs`.

### `US-014` — `customer-api` Identity: Better Auth + Argon2id, Multi-Channel OTP, T&C, 6-Digit PIN, Passkeys, Dormant Check & Privacy (`FR-03`, `FR-04`, `FR-07`, `FR-25`)
- [x] Wire Better Auth Customer realm (`auth_customer.*`, `SameSite=Lax`, Argon2id password/PIN override, Passkey plugin, session list/revoke) plus custom `FR-03` registration (server-enforced `acceptedTerms === true` with `terms_version` + `accepted_at`, `INotificationDeliveryAdapter` Mailpit + sandbox SMS/WhatsApp inbox, `5m` expiry, `60s` cooldown, hourly rate limit), `FR-04` 6-digit PIN (`5` failed -> `15m` `423 Locked` + OTP reset) and `30-day` dormant Email OTP double-verification gate.
- [x] Implement `FR-07` profile/map pinpoint addresses (Indonesia coordinate bounds + AES-256-GCM encryption)/attached masked payment refs/appearance/device revoke (step-up auth) and `FR-25` data export (`1`/`24h`) + active-order-guarded anonymizing account deletion.
- [x] Ship atomic 1:1 detached tests in `backend/tests/integration/customer/auth-privacy.test.ts` (4-Case Matrix against real Postgres 16 + Redis 7) passing via `vitest.dev.config.ts` and `tsc -p backend/tsconfig.test.json --noEmit`.

### `US-015` — `customer-api` Catalog, Two-Layer URLs, Quick Search, Impressions & Wishlist (`FR-01`, `FR-02`, `FR-21`)
- [x] Implement `GET /api/store/catalog` (multi-facet filters), `GET /api/store/products/:origin/:slug-:idA-:idB` (strict lookup by `(idA, idB)`, `404` on `+1` incremented IDs, archived state handling), `GET /api/store/search/suggest` (`p95 < 200ms` parameterized FTS), anonymized `commerce.page_impressions` logging, IP anti-scraping Redis rate limits, and `FR-21` wishlist + back-in-stock size alerts.
- [x] Ship atomic 1:1 detached tests in `backend/tests/integration/customer/catalog-search.test.ts` (4-Case Matrix including `+1` URL tampering -> `404` and rate-limit `429`) passing cleanly.

### `US-016` — `customer-api` Cart, Single Coupon Engine, Atomic `30-Min` Stock Hold & Indonesian Sandbox Payments (`FR-08`, `FR-09`)
- [x] Implement Cart CRUD, single non-stackable coupon T&C validation engine, authoritative integer `IDR` pricing calculation (`merchandiseSubtotal - discount + shipping + serviceCharge + exclusive tax`), order-time fee/tax snapshotting, `Idempotency-Key` deduplication, ACID `SELECT ... FOR UPDATE` `30-min` variant stock hold, and `IPaymentGatewayAdapter` (`GoPay`, `OVO`, `DANA`, Bank VA, `QRIS`, `Alfamart`, `Indomaret`) with idempotent sandbox payment confirmation callback.
- [x] Ship atomic 1:1 detached tests in `backend/tests/integration/customer/checkout-concurrency.test.ts` proving two simultaneous checkouts for the last `EU 42` pair yield exactly `1` HTTP `201` and `1` HTTP `409 Conflict` (`0` negative inventory), duplicate `Idempotency-Key` returns the same order, and duplicate payment callbacks transition `Pending Payment -> Paid` exactly once.

### `US-017` — `customer-api` Orders, Tracking, Verified 5-Star Reviews, `7-Day` Returns/Exchanges & Help/Tickets (`FR-10`, `FR-12`, `FR-13`, `FR-14`)
- [x] Implement Customer order list (`all`/`ongoing`/`succeed`/`cancelled` + filters), tracking timeline & receipt endpoint, pre-payment manual cancel (restoring stock & coupon quota), verified-buyer-only `1–5` star reviews (atomic `rating_avg`/`rating_count` update), `7-day` return/refund & shoe-size exchange requests (magic-byte validated proof uploads via `IStorageAdapter`), and Help FAQ + support ticket endpoints.
- [x] Ship atomic 1:1 detached tests in `backend/tests/integration/customer/orders-reviews-returns.test.ts` (4-Case Matrix including cross-customer `:orderToken` Anti-IDOR `403`/`404`, unverified review `403`, and Day-8 return `422`).

### `US-018` — `admin-dev-api` Staff Auth: Better Auth + TOTP, Idle Timeouts & Live Presence (`FR-05`)
- [x] Wire Better Auth Staff realm (`auth_staff.*`, `SameSite=Strict`, Argon2id), 24-hour email verification + Google Authenticator TOTP onboarding + `8` single-use hashed backup codes, `30s` TOTP replay prevention, server-side idle timeout enforcement (`30m` Ordinary Admin, `30m` Admin Manager, `15m` Developer -> session revoke + `SESSION_IDLE_TIMEOUT` audit), and `60s` presence heartbeat.
- [x] Ship atomic 1:1 detached tests in `backend/tests/integration/admin-dev/staff-auth-totp.test.ts` proving pending staff receive `403` on `/api/ops/dashboard/overview`, replayed TOTP codes fail, and idle expiry revokes sessions (`401`) and logs `SESSION_IDLE_TIMEOUT`.

### `US-019` — `admin-dev-api` Operations CRUD, Shipping Label, Bulk CSV, Flash Sales & `TypedConfirmCrudModal` Enforcement (`FR-10`, `FR-11`, `FR-13`, `FR-16`, `FR-19`, `FR-22`, `FR-23`)
- [x] Implement Dashboard Overview (Order Status Quick-Tracker buckets + Manager-only `GET /api/ops/staff/online` returning `403` to Ordinary Admin), Product/Variant CRUD + soft-delete + Bulk CSV dry-run/commit + Low-Stock (`<= 5`) flags, Order fulfillment (`Paid -> Packing -> Shipped + AWB -> Delivered`), printable shipping label endpoint, unmasked shipping contact details on `GET /api/ops/orders/:orderToken` silently logging `ORDER_PII_VIEWED`, Editable Indonesian Couriers (`IShippingCourierAdapter`), Coupon CRUD, Return/Size-Exchange approval (atomic stock reserve on exchange), and Manager/Dev Scheduled Flash Sales (`FR-22`).
- [x] Enforce server-side `typedConfirmationToken` verification + append-only before/after audit diff writes on every privileged mutation; ship atomic 1:1 detached tests in `backend/tests/integration/admin-dev/ops-crud.test.ts` proving missing/mismatched tokens return `422` and zero writes commit.

### `US-020` — `admin-dev-api` Full Analytics (`aus_analytics_ro_role`) & Date-Range CSV/PDF Reports (`FR-17`, `FR-18`)
- [x] Implement `/api/ops/analytics/*` on dedicated `aus_analytics_ro_role` pool returning all 10 WIB-aligned chart datasets (revenue growth, top provinces, top products overall/per category, gender interaction funnel, impressions vs. conversion, payment rails, local/imported split, EU size histogram, order/return health, coupon AOV) and `/api/ops/reports/{preview,export}` streaming reconciled CSV and `pdfkit` PDF (`DD Mon YYYY` dates) while logging `REPORT_GENERATED`.
- [x] Ship atomic 1:1 detached tests in `backend/tests/integration/admin-dev/analytics-reports.test.ts` verifying Ordinary Admin receives `403` on every analytics/report route and exported report totals reconcile `100%` with snapshotted DB orders.

### `US-021` — `admin-dev-api` Manager Governance, Developer Fee Config, Read-Only Customer PII Vault & Triple-Confirmation Break-Glass (`FR-20`, `FR-24`)
- [x] Implement Admin Manager `/api/ops/staff` (CRUD/suspend/TOTP reset strictly for `ordinary_admin`; `403` if targeting `admin_manager`/`developer`) and scoped `/api/ops/audit/{orders,products}` (`403` Ordinary Admin).
- [x] Implement Developer `/api/ops/dev/admins` (all staff tiers), `/api/ops/dev/fees` (`CONFIRM-FEES`), `/api/ops/dev/audit` (full append-only log including Admin Account Audit History), Read-Only `/api/ops/dev/customers/*` (zero edit endpoints — `405` on writes, zero raw credential hashes/secrets), and `FR-24` Break-Glass Toggle (Manager request -> Developer 3-step `Scope` + `GRANT-PII-ACCESS` + fresh live TOTP -> time-boxed `1h`/`4h` read-only grant -> instant revoke + `PII_RECORD_VIEWED` audit on every view).
- [x] Ship atomic 1:1 detached tests in `backend/tests/integration/rbac-idor/governance-pii.test.ts` proving 5-role boundary integrity and `0` PII/credential leaks.

### `US-022` — Cross-Service Named-Admin Chat, Notification Bell, Security Emails & `worker` Cron Jobs (`FR-15`, `FR-26`)
- [x] Implement `IRealtimeBrokerAdapter` (Redis 7 Pub/Sub -> SSE streams on `customer-api` & `admin-dev-api`) powering `<= 3s` Customer–Staff chat (persisting exact `staff.full_name` & role label on every bubble + active responder presence), in-app Notification Bell (`FR-26`), and sandbox security email alerts (new-device login, PIN/contact change, fee edit, PII toggle).
- [x] Implement `worker` (`IJobSchedulerAdapter` with `pg_try_advisory_lock`) executing: `30m` unpaid order cancel + stock/coupon restore, scheduled flash-sale start/end, break-glass PII grant auto-expiry, idle staff session sweep, and back-in-stock restock notifications (`0 -> >0`).
- [x] Ship atomic 1:1 detached tests in `backend/tests/integration/worker/chat-worker-jobs.test.ts` verifying named attribution, cross-customer chat Anti-IDOR (`403`/`404`), and advisory-locked job idempotency.

### `US-023` — Stage 2 Exit Gate: Live FE–BE Wiring (`USE_MOCKS=false`), Full `test:prod`, `/graphify` & Kickoff Baseline Lock
- [x] Flip `VITE_USE_MOCKS=false` on both `customer-web` (`shop.localhost`) and `admin-dev-web` (`ops.localhost`), verify cross-origin cookie/CSRF/SSE behavior with `/cookie-debugging`, and run full tracked **`pnpm test:prod`** (`backend/vitest.config.ts` + live `frontend/playwright.config.ts` across `1440×900` & `390×844` with `0` failures and `0` skips).
- [x] Run `/graphify` (emitting `graphify-out/GRAPH_REPORT.md`), `/ponytail-audit`, `/ponytail-debt`, and `/requesting-code-review`, resolving all blockers -> **Lock `docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, `docs/stories.md`, and `docs/PLAN.md` Permanently Immutable**.

---

## Stage 2B (2.5) — Local UAT, Checkpoint A App Security, Versioned Release & Freeze Package (`Thread 2B`)

**Active AntiGravity Skills:** `/ponytail full`, `/systematic-debugging`, `/test-driven-development`, `/playwright-qa`, `/ponytail-audit`, `/graphify`, `/security-audit`, `/requesting-code-review`, `/receiving-code-review`, `/ponytail-review`, `/verification-before-completion`

### `US-024` — Live Local UAT Walkthrough & Versioned Release Draft (`docs/releases/v1.0.0-rc.1-uat.md`)
- [x] Execute manual + `/playwright-qa` UAT across all 5 roles and 10 journeys (`J-01`–`J-10`) on the live local stack (`USE_MOCKS=false` + `devops/compose.local.yaml`), confirming Admin order AWB fulfillment + Admin Manager CSV/PDF report export completes in `< 60 seconds`.
- [x] Triage every UAT bug via `/systematic-debugging` + failing detached regression test first in tracked `backend/tests/` or `frontend/tests/` (never inside `src/`), triage any new feature idea (defer to V1.1 or spec as `FR-add-xx`), and record all fixes/addenda in **`docs/releases/v1.0.0-rc.1-uat.md`** without modifying immutable kickoff docs.

### `US-025` — Checkpoint A: Pre-Stage 3 Application Security Audit (Git-Ignored `docs/THREAT_MODEL.md`)
- [x] Run read-only `/ponytail-audit` alongside `graphify-out/GRAPH_REPORT.md` across `frontend/` and `backend/`, and synthesize a 4-tier (`High`/`Medium`/`Low`/`Skip`) risk map inside **git-ignored `docs/THREAT_MODEL.md`** covering Better Auth dual realms, Argon2id PIN lockout, multi-channel OTP, TOTP/idle timeouts, 5-role RBAC/Anti-IDOR, Checkout stock-hold concurrency/idempotency, PII Break-Glass Triple Confirmation, file uploads, and CSRF/CORS/rate limits.
- [x] Preview token cost with `advise.cjs`, run Cloudflare **`/security-audit`** strictly on `High` and `Medium` app logic, patch `100%` of confirmed `High`/`Medium` findings, prove each fix with a permanent tracked detached regression test, mark resolved in git-ignored `docs/THREAT_MODEL.md`, and log sanitized patch summaries in `docs/releases/v1.0.0-rc.1-uat.md`.

### `US-026` — Stage 2B Freeze Package (`docs/TEST-REPORT.md`, Secrets Audit, `CHANGELOG.md` & OpSec Proof)
- [x] Run **`pnpm test:report`** (tracked `backend/vitest.config.ts` + `frontend/playwright.config.ts` against `USE_MOCKS=false`) and generate **`docs/TEST-REPORT.md`** confirming: `0` Failed, `0` Skipped, `0` Missing, `0` tests inside `src/` or root `tests/`, full `US-xxx`/`FR-xx` traceability, and `git check-ignore` passing for `docs/THREAT_MODEL.md` and all local dev test patterns (`**/*.dev.config.ts`, `**/tests/dev/`, `**/*.dev.test.ts`, `**/*.dev.spec.ts`, `**/*.local.test.ts`, `**/*.local.spec.ts`).
- [x] Run `gitleaks detect` + codebase env scan to emit the **Secrets & Env Handoff Audit** table (zero raw secret values printed), add the `[1.0.0]` entry to root **`CHANGELOG.md`**, and verify clean `/graphify` delta -> **Declare Pre-DevOps Code Freeze**.

---

## Stage 3 — Tier-Matched DevOps, CI/CD E2E & Checkpoint B Infra Security (`Thread 3`)

**Active AntiGravity Skills:** `/ponytail full`, `/executing-plans`, `/playwright-ci`, `/security-audit`, `/troubleshooting`, `/ponytail-gain`, `/ponytail-review`, `/verification-before-completion`

### `US-027` — Multi-Stage Non-Root Dockerfiles, Tier 1 Compose, Caddyfile & Rollback/Backup Scripts
- [x] Author multi-stage non-root OCI Dockerfiles (`devops/docker/frontend-customer.Dockerfile`, `devops/docker/frontend-admin-dev.Dockerfile`, `devops/docker/backend.Dockerfile`) using pinned `node:26-alpine` tags, `USER node`, runtime-only secrets (zero `ARG`/`ENV` secrets), `/healthz` + `/readyz` probes, and `15s` `SIGTERM` drain.
- [x] Author `devops/compose.ci.yaml`, `devops/compose.prod.yaml` (Tier 1 single-VPS Compose + Caddy auto-TLS `Caddyfile.prod` + resource caps + `chmod 600` runtime host `.env` — zero K8s/Helm/Argo CD/Prometheus/Grafana bloat), `devops/scripts/backup-pg.sh`, and `devops/scripts/rollback.sh`.
- [x] Verify `.dockerignore` blocks `.env*`, `docs/THREAT_MODEL.md`, `**/tests/`, and all local dev test files from every built image (`docker run --rm --entrypoint sh <img_tag> -c 'ls -la'` confirms zero test/secret files present).

### `US-028` — GitHub Actions CI/CD Pipeline (`ghcr.io`) & Containerized `/playwright-ci`
- [x] Author `.github/workflows/ci.yml` executing sequentially: `pnpm lint` & typechecks (`tsconfig.json` + `backend/tsconfig.test.json`), `gitleaks detect`, Git untracked OpSec guard (`git ls-files` asserts `docs/THREAT_MODEL.md` and `*.dev.config.ts` / `**/tests/dev/` are absent), `pnpm test:prod` (Vitest + Postgres 16 + Redis 7 services), multi-image OCI builds + Trivy `CRITICAL` gate, containerized `/playwright-ci` running tracked `frontend/playwright.config.ts` against `devops/compose.ci.yaml`, and immutable `<git-sha>` + `<semver>` push to `ghcr.io`.
- [x] Verify a fresh push passes `100%` of CI jobs green with zero skipped tests.

### `US-029` — Checkpoint B: Post-Stage 3 Infrastructure Security Audit & `/ponytail-gain`
- [x] Run deterministic `$0` scans: `gitleaks detect`, `trivy config --severity CRITICAL --exit-code 1 devops/`, `trivy fs --scanners vuln,secret,misconfig --severity CRITICAL --exit-code 1 .`, and `trivy image --scanners vuln,secret,misconfig --severity CRITICAL --exit-code 1` on all built images (`0 CRITICAL` findings).
- [ ] Append Stage 3 DevOps surfaces (`devops/docker/*.Dockerfile`, `Caddyfile.prod`, `compose.prod.yaml`, `.github/workflows/ci.yml`, `backup-pg.sh`, `rollback.sh`) to git-ignored `docs/THREAT_MODEL.md`, preview cost via `advise.cjs`, run targeted Cloudflare **`/security-audit`** strictly on `High`/`Medium` DevOps/CI files, patch all confirmed findings, re-verify Trivy + `gitleaks` + containerized `/playwright-ci`, and run `/ponytail-gain` to confirm minimal footprint.

---

## Stage 4 — Production Deployment, Rollback Drill & Observability (`Thread 4`)

**Active AntiGravity Skills:** `/playwright-cli`, `/troubleshooting`, `/finishing-a-development-branch`, `/verification-before-completion`

### `US-030` — Tier 1 Single-VPS Cutover, `< 2 Min` Rollback Drill, Backup/Restore Drill & Alerts
- [ ] Provision human-entered production secrets into host-only `chmod 600 /etc/aus/.env` (never in Git/AI chat), boot `devops/compose.prod.yaml` + Caddy auto-TLS on `shop.<domain>` and `ops.<domain>`, run expand-and-contract migrations, and confirm `/api/store/readyz` & `/api/ops/readyz` return `200`. *(Pending remote VPS provisioning; local Windows Docker Desktop `aus-local-prod` verified separately in `docs/releases/v1.0.0-vps-runbook.md`.)*
- [x] Execute and time a live **fast image rollback drill** via `devops/scripts/rollback.sh <prev-tag>` verifying service recovery and `/readyz` `200` in **`< 2 minutes`**, plus an encrypted `backup-pg.sh` off-box backup & isolated restore drill (`RPO <= 24h`, `RTO <= 30m`). *(Verified locally on isolated `aus-release-drill`: GPG-encrypted `backup-pg.sh` `1.03s`, full volume-wipe restore + re-migrate `20.38s` with 100% row-count match, `rollback.sh` from crash-looping `1.0.0-bad` to `1.0.0-good` `7.49s` with both `/readyz` `200`.)*
- [ ] Verify Tier 1 uptime checks on both `/healthz` endpoints and lightweight unhandled `5xx` error webhook alerting trigger and resolve cleanly. *(Pending remote VPS monitoring setup.)*

### `US-031` — Post-Deploy Live `@smoke`, `v1.0.0` Tag & Branch Closure
- [ ] Run live post-deploy `@smoke` verification via `/playwright-cli` across `https://shop.<domain>` and `https://ops.<domain>` confirming HTTPS, security headers, catalog render, auth guards, and `0` console/5xx errors. *(Pending remote VPS cutover; local HTTP/security-header smoke passed `8/8` on `127.0.0.1:8088`.)*
- [ ] Confirm `docs/THREAT_MODEL.md` and all local dev test files remain absent from `git ls-files`, finalize root `CHANGELOG.md`, create annotated Git tag `v1.0.0`, and close the release branch via `/finishing-a-development-branch`. *(OpSec + `CHANGELOG.md` finalized in Stage 4; `v1.0.0` tag executed immediately after `master` CI + `publish-ghcr` green.)*