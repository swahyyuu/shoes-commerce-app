.PHONY: dev-up dev-down typecheck lint test-dev test-prod test-report

dev-up:
	docker compose -f devops/compose.local.yaml up -d

dev-down:
	docker compose -f devops/compose.local.yaml down

typecheck:
	pnpm typecheck

lint:
	pnpm lint

test-dev:
	pnpm test:dev

test-prod:
	pnpm test:prod

test-report:
	pnpm test:report
