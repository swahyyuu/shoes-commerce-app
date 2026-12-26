# Alpha Universal Sneakers — Deployment Plan Delta Notes

For the full production VPS setup, backup/restore drill, and rollback runbook, see:
- [v1.0.0-stage3-infra.md](file:///d:/AI%20Code%20Project/AI%20Projects/Shoes%20Shop/docs/releases/v1.0.0-stage3-infra.md)
- [v1.0.0-vps-runbook.md](file:///d:/AI%20Code%20Project/AI%20Projects/Shoes%20Shop/docs/releases/v1.0.0-vps-runbook.md)

## v1.7.0 Delta Notes (`wave/v170-w1-foundation-ci-cleanup-shell`)

- **CI Branch Triggers (`.github/workflows/ci.yml`):** `on.push.branches` now includes `"release/**"` and `"wave/**"` alongside `master` and `"feat/**"` so all `4/4` active CI jobs execute automatically on every release parent branch and disposable wave branch.
- **Release Test Reports Path:** Release verification reports are stored under `docs/releases/test-reports/` (e.g. `docs/releases/test-reports/v1.7.0-TEST-REPORT.md`), replacing root `docs/TEST-REPORT.md`.
- **Tracked-File OpSec Guard:** `.env.example`, `.env.prod.example`, `CHANGELOG.md`, and `.agents/rules/` are excluded from Git tracking and `.gitignore`d (no CI workflow step reads `.env*.example`). Zero new host ports or required runtime environment variables are introduced in `v1.7.0` Wave 1.
- **Additive Migration `015`:** `015_v170_notifications_and_presence.sql` creates `ops.notifications` (least-privilege granted to `aus_ops_db_role` only; inaccessible to `aus_analytics_ro_role` and `aus_customer_db_role`) and adds an index on `auth_staff.staff_accounts(last_seen_at DESC, id ASC)`. Rollback restores the `:1.1.0-prev-v170-w1` image tags with zero data loss.
