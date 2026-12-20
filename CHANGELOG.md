# Changelog

All notable changes to **Alpha Universal Sneakers** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Stage 2.5 (`US-022`–`US-023`): `IRealtimeBrokerAdapter` (Redis 7 Pub/Sub → SSE streams on `customer-api` & `admin-dev-api` with keepalive pings, per-origin auth scoping, and clean disconnect cleanup), Named-Admin Chat (`FR-15`) with per-message `sender_display_name` & role label attribution (zero internal staff credentials/role keys leaked to `customer-web`), Notification Bell (`FR-26`) live sync + security alert emails, `IJobSchedulerAdapter` (`pg_try_advisory_lock`) background `worker` running under least-privilege `aus_worker_db_role` (30m unpaid order expiry + stock restore, flash sale activation sweep, PII break-glass expiry, idle staff session sweep, back-in-stock Mailpit alerts), minimal migration `003_worker_bis_email_grant.sql`, live FE–BE client modules (`liveClient.ts`) wired into `CustomerContext`/`OpsContext` when `VITE_USE_MOCKS=false`, and `backend/tests/integration/worker/chat-worker-jobs.test.ts`.
- Stage 0B monorepo foundation (`shared/`, `frontend/`, `backend/`, `devops/`, `docs/releases/`), detached `customer/` vs. `admin-dev/` test layout, tracked prod vs. git-ignored dev test configs, Commit #1 OpSec ignores, `.env.example`, `gitleaks` pre-commit hook, `shared/{contracts,utils,fixtures,tests}`, `frontend/src/common/styles/tokens.css`, and thread-sliced `docs/PLAN.md`.

### Changed
- **V1.0 Kickoff Spec Baseline Locked Immutable (Post-Stage 2):** `docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, `docs/stories.md`, and `docs/PLAN.md` are now permanently frozen. All Stage 2B UAT fixes/addenda and post-launch changes must be recorded strictly in versioned `docs/releases/v*.md` files.
