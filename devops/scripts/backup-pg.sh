#!/bin/sh
# Tier 1 nightly encrypted PostgreSQL backup (RPO <= 24h).
# Requires: POSTGRES_DB, POSTGRES_USER, BACKUP_DIR, BACKUP_AGE_RECIPIENT (or BACKUP_GPG_RECIPIENT).
set -eu

: "${POSTGRES_DB:?POSTGRES_DB is required}"
: "${POSTGRES_USER:?POSTGRES_USER is required}"
: "${BACKUP_DIR:?BACKUP_DIR is required}"
: "${COMPOSE_FILE:=devops/compose.prod.yaml}"
export COMPOSE_FILE
: "${ENV_FILE:=/etc/aus/.env}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/aus_${POSTGRES_DB}_${STAMP}.pgdump"

docker compose --env-file "$ENV_FILE" exec -T postgres \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-privileges > "$OUT_FILE"

if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
  age -r "$BACKUP_AGE_RECIPIENT" -o "${OUT_FILE}.age" "$OUT_FILE"
  rm -f "$OUT_FILE"
  OUT_FILE="${OUT_FILE}.age"
elif [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
  gpg --batch --yes --encrypt --recipient "$BACKUP_GPG_RECIPIENT" --output "${OUT_FILE}.gpg" "$OUT_FILE"
  rm -f "$OUT_FILE"
  OUT_FILE="${OUT_FILE}.gpg"
else
  echo "ERROR: set BACKUP_AGE_RECIPIENT or BACKUP_GPG_RECIPIENT to encrypt backups" >&2
  rm -f "$OUT_FILE"
  exit 1
fi

chmod 0600 "$OUT_FILE"
sha256sum "$OUT_FILE" > "${OUT_FILE}.sha256"
echo "Backup written: ${OUT_FILE}"
