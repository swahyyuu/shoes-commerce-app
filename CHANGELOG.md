# Changelog

All notable changes to **Alpha Universal Sneakers** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.0] - 2026-12-22 (In Progress — Wave 1)

### Changed
- **Wave 1 — Visual System, WebP Media, Fonts, Sticky Navbar, Landing & Footer (`feat/v1.2.0-wave1-visual-shell`):**
  - Documented Wave 1 scope and locked decisions (`1A`, `3A`, `7A`, `8A`) in `docs/releases/v1.2.0-production-storefront.md`.
  - Compressed landing and staged auth photos to WebP under `frontend/public/customer/media/{landing,auth}/` without modifying `.worktrees/aus-v1-foundation/public/`.
  - Applied `Space Grotesk` (display) + `Plus Jakarta Sans` (body/UI, `tabular-nums` on `IDR` amounts) across `tokens.css` and both apps while preserving `Caddyfile.prod` CSP hash.
  - Updated `CustomerShell` with sticky centered navbar, pruned header controls, Back-to-Top button, red trust strip, FAQ accordion footer column, centered copyright, and dedicated `/support` route.
  - Overhauled `HomePage` with `/media/landing/hero-1.webp` hero, automated sliding `ALPHA10` carousel (`hero-2..4.webp`), `⚡ Flash Sale 🔥` band, fanned accordion category strips, `Customer Experience` review deck (without public city/region), shared `ProductCard` white-well/tinted-footer polarity swap, and `StorefrontSkeleton` loaders.

## [1.1.0] - 2026-12-21 (tag `v1.1.0`, commit `df2a89a`)

### Changed
- **Full Frontend UI Redesign (`customer-web` + `admin-dev-web`):**
  - Sampled exact 4-band palette from `color-palette.png` (`#FFFAF3` Warm Ivory, `#FFF2DB` Soft Cream, `#FFE5BF` Warm Peach, `#F62440` Signal Crimson) and documented full WCAG 2.1 AA contrast calibration (`#C41630` primary fill / `#FF5C72` dark link text), Warm Obsidian dark theme companion, and homepage reconciliation (`01_homepage` + `Landing page` + `Landing page 2`) in `docs/releases/v1.1.0-frontend-ui.md`.
  - Redesigned `customer-web` header/footer (`ALPHA` sneaker wordmark, pill search + autocomplete, trust strip w/ `7-day` easy exchange, honest sandbox newsletter signup, `© 2026 Alpha Universal Sneakers`), reconciled Home (asymmetric hero, active `ALPHA10` promo banner, 3-col category strip, `LATEST RELEASES` w/ AA status pills, filterable `EXPLORE ALL SNEAKERS` grid w/ `+` quick-add, peach `FLASH SALE` band w/ live countdown & real integer `IDR` math, community reviews), Catalog (warm cream sidebar + mobile drawer + grid/list toggle), PDP (editorial studio stage + SVG watermark + pill sizes), Checkout (warm peach summary rail + Leaflet pin + courier/payment rails), and Order Tracking (account quick-nav + 5-step horizontal stepper).
  - Redesigned `admin-dev-web` shell & dashboards matching `06_admin_dashboard` (warm cream sidebar w/ active crimson accent bar, pill search top bar, `--bg-kpi` cards, `--bg-peach-soft` table headers) while preserving all RBAC boundaries, TOTP/idle timeouts, `TypedConfirmCrudModal`, `ORDER_PII_VIEWED`, 11 analytics charts, and 3-step PII break-glass flows.
  - Preserved strict bundle isolation (`0` forbidden Admin/Dev/PII/Recharts strings in `frontend/dist/customer/assets/*.js`), `0` FigCraft hits, `0` diffs on immutable V1.0 kickoff specs / `backend/` / `devops/`, and unbroken `Caddyfile.prod` CSP inline script hash (`sha256-VnqAg7qsSiI9JMvLs1RM9uIcVK/IcZRfmdPIZQVn7Ps=`).

## [1.0.0] - 2026-12-21

### Added
- **Stage 4 Release Drills, Runbook & Windows Local Overlay (`US-030`–`US-031`):**
  - Added `docs/releases/v1.0.0-vps-runbook.md` covering VPS Tier 1 production hardening (`chmod 600 /etc/aus/.env`, variable names only from `.env.prod.example`, immutable `ghcr.io` pinning, TLS/HSTS, `migrate`, `@smoke`, backup cron, restore order, `< 2 min` rollback, and Caddy CVE monitoring) plus the Windows Docker Desktop `aus-local-prod` cheat sheet.
  - Added `devops/compose.prod.local-win.yaml` adding pinned `axllent/mailpit:v1.22.3` strictly on `127.0.0.1` (`1025`/`8025`) for interactive local OTP/staff-verify emails without touching `devops/compose.prod.yaml` or `devops/Caddyfile.prod`.
  - Verified isolated `aus-release-drill` release drills: GPG-encrypted `devops/scripts/backup-pg.sh` **`1.03s`** (`28,508` B, `.sha256` `OK`), full volume-wipe restore + re-`migrate` **`20.38s`** (`100%` row-count match across all 5 tables incl. live worker `ORDER_AUTO_CANCELLED` audit row), `devops/scripts/rollback.sh` from crash-looping `1.0.0-bad` to `1.0.0-good` **`7.49s`** (`< 120s` SLA, both `/readyz` `200`), and HTTP/security-header `@smoke` **`8/8` PASS** (zero `Server` header, zero `'unsafe-inline'` in `script-src`).
- **Stage 3 Hardened OCI Images, CI/CD & Checkpoint B (`US-027`–`US-029`):** Multi-stage non-root images (`aus-backend:1.0.0`, `aus-customer-web:1.0.0`, `aus-admin-dev-web:1.0.0` — `0 CRITICAL, 0 HIGH` Trivy), pure-JS compiled `@aus/shared` (zero `tsx` in prod), `devops/compose.{prod,prod.local-smoke,ci}.yaml`, `devops/Caddyfile.{prod,prod.smoke}` (exact SHA-256 CSP hash, zero `'unsafe-inline'` in `script-src`), pinned SHA `.github/workflows/ci.yml` (`ghcr.io` publishing on `master` / `v*.*.*`), and green GitHub Actions CI (`runs/50745086058` @ `125e38d`, `runs/50745730351` @ `44cc4a7`).
- Stage 2B.2 (`US-024`–`US-026`): Full live `AnalyticsPage` wiring (11 chart panels + visible `ApiErrorBanner` on live failure, filter passthrough, zero mock fallback), `aus_worker_db_role` column-level least-privilege DB verification (`003_worker_bis_email_grant.sql` covered in `db-roles.test.ts`), timed 5-role live UAT walkthrough (`AWB` fulfillment `1.67s`, reconciled CSV/PDF export `1.46s`, live SSE named-admin chat `130ms`), git-ignored `docs/THREAT_MODEL.md`, Checkpoint A security audit fixes + tracked regression tests, `docs/TEST-REPORT.md`, and Secrets & Env Handoff Table.
- Stage 2B.1 (`0cc4664`): Complete live FE–BE wiring (`VITE_USE_MOCKS=false`), Checkout map pin coordinate persistence via `PATCH /api/store/addresses/:addressId`, Vite `allowedHosts` for Caddy preview proxies, and detached `@live` Playwright E2E suite (`frontend/playwright.live.config.ts`).
- Stage 2.5 (`US-022`–`US-023`): `IRealtimeBrokerAdapter` (Redis 7 Pub/Sub → SSE streams on `customer-api` & `admin-dev-api` with keepalive pings, per-origin auth scoping, and clean disconnect cleanup), Named-Admin Chat (`FR-15`) with per-message `sender_display_name` & role label attribution (zero internal staff credentials/role keys leaked to `customer-web`), Notification Bell (`FR-26`) live sync + security alert emails, `IJobSchedulerAdapter` (`pg_try_advisory_lock`) background `worker` running under least-privilege `aus_worker_db_role` (30m unpaid order expiry + stock restore, flash sale activation sweep, PII break-glass expiry, idle staff session sweep, back-in-stock Mailpit alerts), minimal migration `003_worker_bis_email_grant.sql`, live FE–BE client modules (`liveClient.ts`) wired into `CustomerContext`/`OpsContext` when `VITE_USE_MOCKS=false`, and `backend/tests/integration/worker/chat-worker-jobs.test.ts`.
- Stage 0B monorepo foundation (`shared/`, `frontend/`, `backend/`, `devops/`, `docs/releases/`), detached `customer/` vs. `admin-dev/` test layout, tracked prod vs. git-ignored dev test configs, Commit #1 OpSec ignores, `.env.example`, `gitleaks` pre-commit hook, `shared/{contracts,utils,fixtures,tests}`, `frontend/src/common/styles/tokens.css`, and thread-sliced `docs/PLAN.md`.

### Changed
- **Removed `FigCraft` From Active Codebase:** Deleted `docs/design-system/aus-v1.figcraft`, removed `*.figcraft binary` from `.gitattributes`, and removed `figcraft` mentions from `AGENTS.md` and `docs/stories.md` (`0` active hits remain; historical mentions in immutable kickoff specs `docs/Architecture.md`, `docs/DESIGN.md`, and `docs/PLAN.md` remain frozen).
- **Release Scripts & Smoke Overlay:** Updated `devops/scripts/{backup-pg,rollback}.sh` to export `COMPOSE_FILE` natively for multi-file overlay drills and added optional `SKIP_PULL=1` support to `rollback.sh` (defaulting to pulling in production); parameterized `devops/compose.prod.local-smoke.yaml` with `:${IMAGE_TAG:-1.0.0}`.
- **V1.0 Kickoff Spec Baseline Locked Immutable (Post-Stage 2):** `docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, and `docs/PLAN.md` remain permanently frozen (`0` diffs).

### Security
- Checkpoint A (`US-025`): Fixed `1` High (payment webhook `amountIdr` mismatch rejection + audit log), `3` Medium (shared `escapeLike` SQL wildcard escaping across 6 remaining search routes, Redis rate limits on customer chat endpoints, `http(s)`-only scheme validation on courier `trackingUrlTemplate`), and `1` Low (staff verification email route `/admin/verify`), each backed by a permanent tracked regression test.
- **Residual Edge Caddy Monitoring:** `caddy:2-alpine` (`sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0`, `2.11.9-alpine` / Alpine `3.24.4` / Go `1.27.3`) carries `24 HIGH, 0 CRITICAL` upstream CVEs (`CVE-2026-116587` unfixed); mitigated via `read_only`, `cap_drop: ALL` (+ `NET_BIND_SERVICE`), `no-new-privileges`, strict CSP, and `-Server`. Monitor upstream digest weekly and re-pin when Alpine `3.24` / Go `1.27.5+` rebuild lands.
