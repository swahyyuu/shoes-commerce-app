# Alpha Universal Sneakers — Project Engineering Instructions

## Spec Precedence & Versioned Releases
- Kickoff specs (`@docs/PRD.md`, `@docs/DESIGN.md`, `@docs/Architecture.md`, `@docs/stories.md`, `@docs/PLAN.md`) are the **immutable V1.0 baseline — never edit them after Stage 2**.
- Stage 2B UAT fixes/additions and post-launch changes live in `@docs/releases/v*.md` (indexed in `@CHANGELOG.md`), which **extend and override** the kickoff baseline. Always read the latest `@docs/releases/v*.md` before modifying code.

## Simplicity First & Pragmatic SOLID (Always-On Ponytail)
- Load and follow `/ponytail` (`lite` in Stage 0C, `full` in Stages 1-3) before proposing changes, adding dependencies, or writing code.
- Ladder: YAGNI -> reuse existing codebase/stdlib/native platform -> smallest correct diff.
- Pragmatic SOLID: Wrap only the **7 macro external boundaries** (`IStorageAdapter`, `INotificationDeliveryAdapter`, `IPaymentGatewayAdapter`, `IShippingCourierAdapter`, `IRealtimeBrokerAdapter`, `IJobSchedulerAdapter`, `IRateLimitStoreAdapter`) with `// shortcut:` upgrade ceilings; **ban 1-implementation boilerplate interfaces** on internal services.
- Non-Negotiable Floor: Minimality NEVER cuts `@docs/PRD.md`/release rules, 5-role RBAC/Anti-IDOR, two-layer non-sequential URLs, Zero-Leak Secrets, WCAG AA, or the Stage 2 4-Case Test Matrix.
- Run `/ponytail-review` before thread handoffs; `/ponytail-audit` + `/ponytail-debt` at Stage 2 & 2B exits.

## Stage-to-Skill Routing (Load Only Active Stage Skills)
- **Always-On:** `/ponytail full` (`lite` in 0C), `/verification-before-completion`, `/systematic-debugging` (on bugs), `/ponytail-review` (pre-handoff)
- **0B Init:** `/using-git-worktrees`, `/using-superpowers`, `/brand`, `/design-system`, `/writing-plans`
- **0C.1 UI Build:** `figcraft` MCP *(port `7979`)*, `/design`, `/ui-ux-pro-max`, `/ui-styling`, `/animate`, `/banner-design`
- **0C.2 UI Gate:** `/impeccable`, `/chrome-devtools`, `/a11y-debugging`
- **Stage 1 (`@mock`):** `/executing-plans`, `/subagent-driven-development`, `/playwright-core`, `/playwright-pom`, `/playwright-frontend`, `/a11y-debugging`, `/debug-optimize-lcp`, `/memory-leak-debugging`
- **Stage 2 (Live):** `/executing-plans`, `/test-driven-development`, `/create-auth`, `/better-auth-best-practices`, `/better-auth-security-best-practices`, `/two-factor-authentication-best-practices`, `/email-and-password-best-practices`, `/playwright-qa`, `/cookie-debugging`, `/graphify`, `/ponytail-audit`, `/ponytail-debt`, `/requesting-code-review`
- **Stage 2B (UAT & Checkpoint A App Security):** `/systematic-debugging`, `/test-driven-development`, `/playwright-qa`, `/ponytail-audit`, `/graphify`, `/security-audit` *(High/Med app logic via git-ignored `docs/THREAT_MODEL.md`)*, `/requesting-code-review`, `/receiving-code-review`
- **Stage 3 (CI/CD & Checkpoint B Infra Security):** `/executing-plans`, `/playwright-ci`, `/security-audit` *(High/Med DevOps/CI/Caddy after Trivy)*, `/troubleshooting`, `/ponytail-gain`
- **Stage 4 (Prod):** `/playwright-cli`, `/troubleshooting`, `/finishing-a-development-branch`

## Fast Verification Commands (Git-Ignored Dev Loop vs. Tracked Prod Gate)
- Typecheck & Lint: `pnpm typecheck` *(includes `tsc -p backend/tsconfig.json --noEmit` & `tsc -p backend/tsconfig.test.json --noEmit`)* `&& pnpm lint`
- **Fast Dev Loop (`test:dev` — Local-Only, Git-Ignored):** `pnpm --filter backend test:dev` (`vitest.dev.config.ts`) | `pnpm --filter frontend test:dev` (`playwright.dev.config.ts --grep @mock`)
- **Prod-Ready Gate (`test:prod` — Tracked in GitHub / CI):** `pnpm test:prod` (`backend/vitest.config.ts` + `frontend/playwright.config.ts` across `1440x900` & `390x844`) | `pnpm test:report`

## Task-Completion Preview & Sync Rule
- After every Stage 0C/1 task, keep `customer-web` (`shop.localhost`) and `admin-dev-web` (`ops.localhost`) preview servers running on fixed ports and print clickable route, state-toggle, and protected guard-test URLs.
- Check `[x]` in `@docs/stories.md` (or active `@docs/releases/v*.md`) before closing any thread.

## 3-Tier Agent Boundaries
- **Always Do:** Keep `customer/` and `admin-dev/` strictly separated across `frontend/`, `backend/`, and detached `tests/` (`backend/tests/{unit,integration}/`, `frontend/tests/{unit,e2e,pages}/`, `shared/tests/`); keep local dev test files (`*.dev.config.ts`, `**/tests/dev/`, `*.dev.test.ts`, `*.dev.spec.ts`, `*.local.test.ts`, `*.local.spec.ts`) and `docs/THREAT_MODEL.md` git-ignored; run `pnpm test:dev` per task and `pnpm test:prod` at stage exits; import contracts from `shared/contracts/`; write atomic 1:1 backend tests (4-Case Matrix); enforce zero-flash guards; run `/graphify` at Stage 2 & 2B exits.
- **Ask First:** Schema/contract changes, new runtime containers beyond locked Tier 1 (`customer-web`, `admin-dev-web`, `customer-api`, `admin-dev-api`, `worker`, Postgres 16, Redis 7 `64mb`, Caddy), new libraries when native APIs exist, or any Tier 2–3 upgrade.
- **Never Do:** Commit `docs/THREAT_MODEL.md` or local dev test files (`*.dev.config.ts`, `**/tests/dev/`, `*.dev.test.ts`, `*.dev.spec.ts`, `*.local.test.ts`, `*.local.spec.ts`) to GitHub; put `*.test.ts`/`*.spec.ts` inside `src/` or create a root `tests/` folder; run heavy prod Docker/full E2E on tiny dev edits or skip `pnpm test:prod` at exit gates; edit immutable kickoff specs after Stage 2; put real secrets in dev/Git or write `|| 'dev-secret'` fallbacks; trust URL params for auth/pricing; mock Postgres/Redis in integration tests; grant `UPDATE`/`DELETE` on `ops.audit_logs`; or bind local Docker ports to `0.0.0.0`.