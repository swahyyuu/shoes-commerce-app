#!/bin/sh
# Fast (< 2 min) immutable image-tag rollback helper for Tier 1 Compose deployment.
# Usage: ./devops/scripts/rollback.sh <previous-image-tag>
set -eu

PREV_TAG="${1:-}"
if [ -z "$PREV_TAG" ] || [ "$PREV_TAG" = "latest" ]; then
  echo "Usage: $0 <pinned-previous-image-tag> (never 'latest')" >&2
  exit 1
fi

: "${COMPOSE_FILE:=devops/compose.prod.yaml}"
export COMPOSE_FILE
: "${ENV_FILE:=/etc/aus/.env}"

echo "Rolling back AUS stack to IMAGE_TAG=${PREV_TAG}..."
if [ "${SKIP_PULL:-0}" != "1" ]; then
  IMAGE_TAG="$PREV_TAG" docker compose --env-file "$ENV_FILE" pull \
    customer-api admin-dev-api worker customer-web admin-dev-web
fi
IMAGE_TAG="$PREV_TAG" docker compose --env-file "$ENV_FILE" up -d --no-deps \
  customer-api admin-dev-api worker customer-web admin-dev-web

for svc in customer-api admin-dev-api; do
  port=3001
  [ "$svc" = "admin-dev-api" ] && port=3002
  ok=0
  i=0
  while [ "$i" -lt 24 ]; do
    if docker compose --env-file "$ENV_FILE" exec -T "$svc" \
      node -e "fetch('http://127.0.0.1:${port}/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
      ok=1
      break
    fi
    i=$((i + 1))
    sleep 3
  done
  if [ "$ok" -ne 1 ]; then
    echo "ERROR: ${svc} did not return /readyz 200 after rollback" >&2
    exit 1
  fi
done

echo "Rollback to IMAGE_TAG=${PREV_TAG} healthy."
