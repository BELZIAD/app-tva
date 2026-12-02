#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: scripts/restore-db.sh <backup.dump.age>" >&2
  exit 2
fi
: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL to the exact restore target}"
: "${AGE_IDENTITY_FILE:?Set AGE_IDENTITY_FILE to the private age identity file}"
: "${RESTORE_CONFIRM:?Set RESTORE_CONFIRM=YES only after confirming the target database}"
if [[ "$RESTORE_CONFIRM" != "YES" ]]; then
  echo "Restore refused. This operation replaces matching database objects. Review the target, then set RESTORE_CONFIRM=YES." >&2
  exit 1
fi
command -v pg_restore >/dev/null || { echo "pg_restore is required (use a client compatible with the server major version)." >&2; exit 1; }
command -v age >/dev/null || { echo "age is required: https://age-encryption.org/" >&2; exit 1; }
export PGSSLMODE="${PGSSLMODE:-require}"
[[ -r "$AGE_IDENTITY_FILE" ]] || { echo "Cannot read AGE_IDENTITY_FILE." >&2; exit 1; }
[[ -r "$1" ]] || { echo "Cannot read backup file: $1" >&2; exit 1; }

age --decrypt --identity "$AGE_IDENTITY_FILE" "$1" | pg_restore --clean --if-exists --no-owner --dbname="$SUPABASE_DB_URL"
echo "Restore completed. Verify application data and auth/storage configuration before resuming service."
