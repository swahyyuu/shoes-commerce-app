# Codebase DRY Audit & Safe Refactor Ledger

- **Base Branch:** `feat/catalog-and-home-layout` (`15e42da`) — stacked instead of `master` (`9d27f65`) because `feat/catalog-and-home-layout` is 3 unmerged commits ahead of `master` and modified `HomePage.tsx`, `catalog.ts`, `seed.ts`, `ProductDetailPage.tsx`, `app.css`, and `shared/fixtures/catalog.ts`.
- **Refactor Branch:** `refactor/dry-shared-audit`
- **Immutable Baseline & Infra:** `docs/PRD.md`, `docs/DESIGN.md`, `docs/Architecture.md`, `docs/PLAN.md`, `docs/stories.md`, `devops/docker/*`, and `.worktrees/aus-v1-foundation/` — `0` diffs.
- **Scope Scanned:** `150` tracked files (`49,798` lines) under `frontend/src/`, `frontend/tests/`, `backend/src/`, `backend/tests/`, `backend/seeds/`, and `shared/`.

---

## 1. Consolidated Modules (Verified Safe)

| Finding | Classification | Target Module | Copies Unified | Files Updated | Notes |
| :--- | :--- | :--- | :---: | :---: | :--- |
| `parseOrThrow` Zod -> `422 AppError` | Consolidate | `backend/src/common/errors.ts` | 11 | 11 route files | Parameterized `fallbackMessage` & `includeIssues` flag preserves 100% identical error payloads across all routes. |
| `slugify` URL slug helper | Consolidate | `shared/utils/format.ts` (re-exported in `frontend/src/common/format.ts`) | 2 | `backend/src/admin-dev/routes/products.ts`, `frontend/src/admin-dev/services/opsApi.ts` | Pure helper consumed by both backend and frontend. |
| `VALID_ORDER_TRANSITIONS` map | Consolidate | `shared/contracts/common.ts` | 3 | `backend/src/admin-dev/routes/orders.ts`, `frontend/src/admin-dev/services/opsApi.ts`, `frontend/src/admin-dev/pages/OrdersPages.tsx` | Pure public order-status state machine; zero staff/PII strings; tree-shaken out of `customer-web`. |
| `MarkNotificationReadSchema` | Consolidate | `shared/contracts/common.ts` | 2 | `backend/src/admin-dev/routes/dashboard-notifications.ts`, `backend/src/customer/routes/chat-notifications.ts` | Shared Zod discriminated union (`single` \| `all`). |
| `toQueryString` URL query serializer | Consolidate | `frontend/src/common/utils/http.ts` | 2 | `frontend/src/customer/services/liveClient.ts`, `frontend/src/admin-dev/services/liveClient.ts` | Pure non-privileged helper; HTTP clients, error classes, and `x-typed-confirmation-token` header remain isolated. |
| Draft storage plumbing (`resolveStorage`, recursive key sanitizer, read/write/clear) | Consolidate | `frontend/src/common/utils/storage.ts` | 2 | `frontend/src/customer/data/draftStorage.ts`, `frontend/src/admin-dev/data/opsDraftStorage.ts` | Parameterized by caller-supplied prefix, allowlist, and regex; zero `aus:ops:` or staff patterns in `common/`. |
| Backend integration test helpers (`loadTestEnv`, `decodeBase32`, `generateTotp`, `extractSetCookieRaw`, `extractCookiePair`, `resetRedisKeys`, `resetRedisAuthKeys`, `clearRateLimits`, `fetchLatestMailpitOtp`, `fetchLatestMailpitOtpWithSubject`, `fetchLatestMailpitVerifyToken`, `waitForMailpitSubject`, `extractPdfText`, `decodePdfReadableText`) | Consolidate | `backend/tests/helpers/integration.ts` | 10+ files (34+ helper copies) | All 10 files under `backend/tests/integration/` | Reuses production `decodeBase32` / `computeTotpAtStep` from `backend/src/admin-dev/totp.ts` to avoid drift. Zero production imports. |
| `createMemoryStorage` unit test helper | Consolidate | `frontend/tests/helpers/memoryStorage.ts` | 2 | `frontend/tests/unit/customer/draft-storage.test.ts`, `frontend/tests/unit/admin-dev/csv-idle-drafts.test.ts` | Pure test helper; zero production imports. |

### Before / After Metrics
- **Modified tracked files:** `33` files (`+252` / `-1,054` lines -> net **`-802` lines**)
- **New shared/helper files:** `4` files (`frontend/src/common/utils/http.ts` `13` lines, `frontend/src/common/utils/storage.ts` `122` lines, `backend/tests/helpers/integration.ts` `201` lines, `frontend/tests/helpers/memoryStorage.ts` `15` lines = `351` lines)
- **Net repository delta:** **`+603 / -1,054` (`-451` net lines)**
- **Duplicate helpers eliminated:** `parseOrThrow` (11x -> 1), `loadTestEnv` (10x -> 1), `decodeBase32` (4 test copies -> 1 re-export), `generateTotp` / `generateRfc6238Totp` (4x -> 1), `extractCookiePair` / `extractCookieValue` / `cookiePair` (9x -> 1), `resetRedisAuthKeys` / `clearRateLimits` (8x -> 1), Mailpit polling helpers (5x -> 1 core poller), `VALID_ORDER_TRANSITIONS` (3x -> 1), `MarkNotificationReadSchema` (2x -> 1), `slugify` (2x -> 1), `toQueryString` (2x -> 1), draft storage plumbing (2x -> 1), `createMemoryStorage` (2x -> 1).

### Verification Evidence
- `pnpm typecheck`: PASS (`0` errors across `shared`, `frontend`, `backend`, `backend` tests)
- `pnpm lint`: PASS (`0` errors, `0` warnings)
- `pnpm --filter @aus/shared test`: PASS (`4/4` files, `18/18` tests)
- `pnpm --filter @aus/frontend test:unit`: PASS (`7/7` files, `24/24` tests)
- `pnpm --filter @aus/backend build`: PASS (`0` errors)
- `pnpm --filter @aus/backend test`: `5/5` unit test files (`23/23` tests) PASS; `10/10` integration test files require a local root `.env` (`Test-Path .env` is `False`; only `devops/.env.local-prod` exists in this checkout, so CI `backend-integration` remains the live integration gate)
- `VITE_USE_MOCKS=false` frontend build + `customer-web` bundle scan: PASS (`15` JS chunks scanned, **`0` forbidden hits** including `recharts`, `PiiBreakGlassModal`, `ordinary_admin`, `admin_manager`, `GRANT-PII-ACCESS`, `ORDER_PII_VIEWED`, `TypedConfirmCrudModal`, `/dev/customers`, `figcraft`, `x-typed-confirmation-token`, `aus:ops:`, `VALID_ORDER_TRANSITIONS`)
- `VITE_USE_MOCKS=true` Playwright dual-viewport (`1440×900` & `390×844`): `35/36` passed in 6-worker parallel run + `1/1` isolated rerun of `desktop-1440x900` LCP gate (parallel CPU spike `2752ms` -> isolated `496.0ms` cold / `468.0ms` warm); `0` skips, `0` critical/serious `axe-core` violations (Light & Dark), `CLS = 0.0000`, `0` CDP DOM/listener leaks (`ChatDrawer`, `TypedConfirmCrudModal`, `PiiBreakGlassModal`).

---

## 2. Intentionally Isolated, Skipped & Verified Clean

| Module / Pattern | Classification | Reason |
| :--- | :--- | :--- |
| `backend/src/customer/auth-realm.ts` vs `backend/src/admin-dev/auth-realm.ts` | Keep Isolated (Security/Boundary) | Separate Better Auth realms, cookie prefixes (`aus_cust.` vs `aus_staff.`), secrets, TOTP enforcement, and DB roles (`aus_customer_db_role` vs `aus_ops_db_role`). |
| `backend/src/customer/{app,server}.ts` vs `backend/src/admin-dev/{app,server}.ts` | Keep Isolated (Security/Boundary) | Separate Fastify processes, CORS origins, route trees, and DB pools. |
| `frontend/src/customer/services/liveClient.ts` (`apiJson`) vs `frontend/src/admin-dev/services/liveClient.ts` (`opsJson`) | Keep Isolated (Security/Boundary) | Keeps `x-typed-confirmation-token` and `OpsApiError` out of `customer-web`. |
| `frontend/src/admin-dev/components/*` (`Recharts`, `TypedConfirmCrudModal`, `PiiBreakGlassModal`, `RequireStaffRole`, `StaffIdleWarningModal`) | Keep Isolated (Security/Boundary) | Never moved into `frontend/src/common/` or `shared/`. |
| `frontend/src/customer/main.tsx` vs `frontend/src/admin-dev/main.tsx` (16 lines identical) | Keep Isolated (Security/Boundary) | Separate Vite/Docker SPA entrypoints. |
| `frontend/tests/e2e/live/journeys.live.spec.ts` (`decodeBase32`) | Keep Isolated (Package Boundary) | Avoids importing `backend/src/` internals from `frontend/` Playwright E2E spec. |
| `backend/src/customer/routes/help.ts` vs `frontend/src/customer/data/mockData.ts` FAQs | Skip (Prod Zero-Mock) | `mockData.ts` is dev/test-only mock fixture data excluded under `VITE_USE_MOCKS=false`. |
| `backend/src/admin-dev/routes/products.ts` vs `frontend/src/admin-dev/services/opsApi.ts` (`batchSkus`) | Skip (Server Authority) | `opsApi.ts` is `@mock` fallback only; server validation stays authoritative. |
| DB row interfaces (`ProductRow`, `OrderRow`, `CouponRow`) across `customer/` and `admin-dev/` | Skip (Boundary) | `ops` queries select internal/PII columns that `customer` must never project. |
| `backend/src/admin-dev/routes/analytics-reports.ts` (`todayWibYmd`) | Skip (Too Minor) | 8-line `YYYY-MM-DD` formatter; distinct from `formatDateWib` (`DD Mon YYYY`). |
| `frontend/src/customer/pages/CatalogPage.tsx` (`Min Rp ${priceMin}`) | Skip (Raw String Param) | Displays raw query param string, not an integer IDR amount. |
| `.query(` inside `for` loops in `backend/src/` (15 sites) | Verified Clean (No Hot-Path N+1) | All are bounded transactional writes (8 backup codes, 1–5 tiers, 1–10 cart/order lines, 1–20 variants, migrations, worker batches). |
| `frontend/src/common/styles/app.css` | Verified Clean (0 Duplicate Rules) | `body` and `.review-fan-card` recur only inside `@media print` and `@media (prefers-reduced-motion: reduce)`. |
| `frontend/src/common/components/InfoTooltip.tsx` | Verified Clean | Currently imported by `admin-dev` only; contains zero privileged strings and is tree-shaken out of `customer-web`. |
