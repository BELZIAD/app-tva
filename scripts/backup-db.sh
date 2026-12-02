#!/usr/bin/env bash
set -euo pipefail

: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL to the intended database connection string}"
: "${AGE_RECIPIENT:?Set AGE_RECIPIENT to the public age recipient key}"

command -v pg_dump >/dev/null || { echo "pg_dump is required (use a client compatible with the server major version)." >&2; exit 1; }
command -v age >/dev/null || { echo "age is required: https://age-encryption.org/" >&2; exit 1; }
export PGSSLMODE="${PGSSLMODE:-require}"

backup_dir="${BACKUP_DIR:-./backups}"
mkdir -p "$backup_dir"
umask 077
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
output="$backup_dir/app-tva-${stamp}.dump.age"
temporary="${output}.tmp"
trap 'rm -f "$temporary"' EXIT

pg_dump --format=custom --no-owner "$SUPABASE_DB_URL" | age --encrypt --recipient "$AGE_RECIPIENT" --output "$temporary"
mv "$temporary" "$output"
trap - EXIT
echo "Encrypted backup written: $output"
