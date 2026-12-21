# Alpha Universal Sneakers

Origin-isolated full-stack footwear e-commerce platform and internal operations console built as a TypeScript monorepo (`pnpm` workspaces).

## Architecture Overview

Strict separation between the customer storefront and staff operations across frontend bundles, backend APIs, authentication secrets, database roles, and edge origins:

| Service | Origin / Port (Internal) | Responsibility |
| :--- | :--- | :--- |
| `customer-web` | `shop.*` (`8080`) | Public React SPA storefront (zero admin/dev/PII/chart code bundled) |
| `admin-dev-web` | `ops.*` (`8080`) | Staff operations & Dev governance React SPA (`Ordinary Admin`, `Admin Manager`, `Dev`) |
| `customer-api` | `/api/store*` (`3001`) | Fastify storefront API, customer auth, checkout, SSE notifications/chat |
| `admin-dev-api` | `/api/ops*` (`3002`) | Fastify staff API, RBAC, analytics, PII break-glass vault, audit logs, SSE |
| `worker` | internal only | Advisory-locked background jobs (unpaid order expiry, flash sales, alerts) |
| `postgres` | `5432` (internal only) | PostgreSQL 16 with per-service least-privilege roles & append-only `ops.audit_logs` |
| `redis` | `6379` (internal only) | Redis 7 (`64mb`) for rate limiting and Pub/Sub SSE event fan-out |
| `caddy` | `80`/`443` (`127.0.0.1:8088` local smoke) | Reverse proxy, TLS termination, HSTS, strict CSP, origin isolation |

## Tech Stack

- **Monorepo:** `pnpm` workspaces (`shared/`, `frontend/`, `backend/`, `devops/`)
- **Frontend:** React 19, Vite 6, Tailwind CSS 4, TypeScript 5.8, Motion 12, Leaflet 1.9, Recharts 2.15 (admin-dev only)
- **Backend:** Fastify 5, Better Auth 1.7 (separate customer & staff secrets + passkey/TOTP support), Zod 3, Pino 10, `pg`, `ioredis`, PDFKit
- **Testing:** Vitest 3 (shared, backend unit/integration, frontend unit), Playwright 1.51 + `@axe-core/playwright` (`1440×900` & `390×844`, Light & Dark)
- **Infrastructure:** Multi-stage non-root OCI images (`node` / `nginx`), Docker Compose, Caddy 2, GitHub Actions (`ghcr.io` publishing)

## Quickstart

### 1. Local Development (Node + Local Postgres/Redis)

```bash
cp .env.example .env            # Fill local-only values; never commit .env
pnpm install
pnpm db:up                      # devops/compose.local.yaml
pnpm db:migrate
pnpm db:seed

# Run apps in separate terminals
pnpm dev:customer-api
pnpm dev:admin-dev-api
pnpm dev:worker
pnpm --filter @aus/frontend dev:customer
pnpm --filter @aus/frontend dev:admin
```

### 2. Local Production Smoke on Windows Docker Desktop (`aus-local-prod`)

Runs hardened production images strictly on loopback (`127.0.0.1:8088`) with Mailpit (`127.0.0.1:8025`) for local OTP/staff verification emails and zero host-published DB/Redis/API ports. See `docs/releases/v1.0.0-vps-runbook.md` for full setup of git-ignored `devops/.env.local-prod` (keys from `.env.prod.example`).

```powershell
$ca = @(
  "-p", "aus-local-prod",
  "--env-file", "devops/.env.local-prod",
  "-f", "devops/compose.prod.yaml",
  "-f", "devops/compose.prod.local-smoke.yaml",
  "-f", "devops/compose.prod.local-win.yaml"
)
docker compose @ca up -d --wait
```

- Storefront: `http://shop.localhost:8088`
- Operations Console: `http://ops.localhost:8088`
- Local Mailpit UI: `http://127.0.0.1:8025`

Stop without deleting volumes: `docker compose @ca stop`.

## Verification Commands

```bash
pnpm typecheck                  # Builds @aus/shared and typechecks all packages + backend tests
pnpm lint                       # ESLint across the monorepo
pnpm --filter @aus/shared test
pnpm --filter @aus/frontend test:unit
pnpm --filter @aus/backend build
pnpm --filter @aus/frontend build
pnpm test:prod                  # Full tracked Vitest + Playwright suite (requires DB/Redis for backend integration)
```

For fast local-only iteration, `pnpm test:dev` uses git-ignored dev configs when present.

## Security & Repo Hygiene

- **Origin & Bundle Isolation:** `customer-web` builds fail if any admin/dev/PII/Recharts identifiers leak into `frontend/dist/customer/assets/*.js`.
- **Edge Headers:** `devops/Caddyfile.prod` enforces HSTS, `X-Frame-Options: DENY`, `nosniff`, `-Server`, and a SHA-256 CSP `script-src` without `'unsafe-inline'`.
- **Least-Privilege DB & Secrets:** Append-only `ops.audit_logs` (`UPDATE`/`DELETE`/`TRUNCATE` revoked); `.env*` secrets, certificates, backups, `.impeccable/`, and `docs/THREAT_MODEL.md` are excluded via `.gitignore` and recursive `.dockerignore` rules.
- **Operations Scripts:** Encrypted backups via `devops/scripts/backup-pg.sh` and `< 2 min` rollback via `devops/scripts/rollback.sh`.

## Documentation

- [Changelog](CHANGELOG.md)
- [Engineering Guidelines](AGENTS.md)
- [v1.0.0 VPS & Local Production Runbook](docs/releases/v1.0.0-vps-runbook.md)
- [v1.1.0 Frontend UI Release Notes](docs/releases/v1.1.0-frontend-ui.md)
