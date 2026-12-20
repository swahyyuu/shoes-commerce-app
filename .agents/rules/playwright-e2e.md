---
trigger: glob
globs: "frontend/tests/**/*.ts"
---
# Playwright E2E Testing Rules (Git-Ignored Dev vs. Tracked Prod Configs)
- Mirror `customer/` vs. `admin-dev/` strictly inside `frontend/tests/` (`e2e/customer/`, `e2e/admin-dev/`, `e2e/security-guards/`, `pages/customer/`, `pages/admin-dev/`, `unit/`); never create a top-level root `tests/` folder.
- **Git-Ignored Dev vs. Tracked Prod Config Split:** Use git-ignored `frontend/playwright.dev.config.ts` (and local-only `frontend/tests/dev/`, `*.dev.spec.ts`, `*.local.spec.ts` — never uploaded to GitHub) with `reuseExistingServer: true` for fast single-spec / `@mock` iteration. Use committed `frontend/playwright.config.ts` (100% suite across `1440x900` & `390x844` in Light and Dark themes, 5-role direct-URL/Anti-IDOR negative checks, `customer-web` zero-admin-bundle check, WCAG `axe-core`, and LCP `< 2.0s` / CLS `< 0.05` checks against prod preview builds or `devops/compose.ci.yaml`) at stage exits and Stage 3 CI/CD.
- Use typed Page Object Models mapped 1:1 to `J-01`–`J-10` in `docs/PRD.md` with stable `data-testid` selectors.
- **Zero-Skip Gate:** Never leave `test.skip`, `test.fixme`, or `.only` in committed specs; ensure `pnpm test:report` emits clean JSON/HTML results for `docs/TEST-REPORT.md`.