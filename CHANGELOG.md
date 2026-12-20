# Changelog

All notable changes to **Alpha Universal Sneakers** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-21 (Stage 2B RC / Pre-DevOps Code Freeze)

### Added
- Stage 2B.2 (`US-024`–`US-026`): Full live `AnalyticsPage` wiring (11 chart panels + visible `ApiErrorBanner` on live failure, filter passthrough, zero mock fallback), `aus_worker_db_role` column-level least-privilege DB verification (`003_worker_bis_email_grant.sql` covered in `db-roles.test.ts`), timed 5-role live UAT walkthrough (`AWB` fulfillment `1.67s`, reconciled CSV/PDF export `1.46s`, live SSE named-admin chat `130ms`), git-ignored `docs/THREAT_MODEL.md`, Checkpoint A security audit fixes + tracked regression tests, `docs/TEST-REPORT.md`, and Secrets & Env Handoff Table.
- Stage 2B.1 (`0cc4664`): Complete live FE–BE wiring (`VITE_USE_MOCKS=false`), Checkout map pin coordinate persistence via `PATCH /api/store/addresses/:addressId`, Vite `allowedHosts` for Caddy preview proxies, and detached `@live` Playwright E2E suite (`frontend/playwright.live.config.ts`).
- Stage 2.5 (`US-022`–`US-023`): `IRealtimeBrokerAdapter` (Redis 7 Pub/Sub → SSE streams on `customer-api` & `admin-dev-api` with keepalive pings, per-origin auth scoping, and clean disconnect cleanup), Named-Admin Chat (`FR-15`) with per-message `sender_display_name` & role label attribution (zero internal staff credentials/role keys leaked to `customer-web`), Notification Bell (`FR-26`) live sync + security alert emails, `IJobSchedulerAdapter` (`pg_try_advisory_lock`) background `worker` running under least-privilege `aus_worker_db_role` (30m unpaid order expiry + stock restore, flash sale activation sweep, PII break-glass expiry, idle staff session sweep, back-in-stock Mailpit alerts), minimal migration `003_worker_bis_email_grant.sql`, live FE–BE client modules (`liveClient.ts`) wired into `CustomerContext`/`OpsContext` when `VITE_USE_MOCKS=false`, and `backend/tests/integration/worker/chat-worker-jobs.test.ts`.
- Stage 0B monorepo foundation (`shared/`, `frontend/`, `backend/`, `devops/`, `docs/releases/`), detached `customer/` vs. `admin-dev/` test layout, tracked prod vs. git-ignored dev test configs, Commit #1 OpSec ignores, `.env.example`, `gitleaks` pre-commit hook, `shared/{contracts,utils,fixtures,tests}`, `frontend/src/common/styles/tokens.css`, and thread-sliced `docs/PLAN.md`.

### Security
- Checkpoint A (`US-025`): Fixed `1` High (payment webhook `amountIdr` mismatch rejection + audit log), `3` Medium (shared `escapeLike` SQL wildcard escaping across 6 remaining search routes, Redis rate limits on customer chat endpoints, `http(s)`-only scheme validation on courier `trackingUrlTemplate`), and `1` Low (staff verification email route `/admin/verify`), each backed by a permanent tracked regression test.

### Changed
- **V1.0 Kickoff Spec Baseline Locked Immutable (Post-Stage 2):** `docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, `docs/stories.md`, and `docs/PLAN.md` are now permanently frozen. All Stage 2B UAT fixes/addenda and post-launch changes must be recorded strictly in versioned `docs/releases/v*.md` files.

### Notes for Stage 3
- Production `backend.Dockerfile` must compile `@aus/shared` TypeScript sources to JS (or bundle cleanly) so Node runs backend services and the `worker` without `tsx` in production.
- Add production Caddy edge TLS/HSTS, `Secure` cookies (`NODE_ENV=production`), `trustProxy: 1`, strict CSP (allowing OpenStreetMap tiles for Leaflet), and optionally deduplicate overlapping Caddy/Fastify security headers.
