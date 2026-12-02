#!/bin/sh
set -eu

# Called by the official Postgres image on an empty data directory. The Make
# target can run the same SQL again for an already initialized development DB.
psql --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=app_password="$DB_APP_PASSWORD" \
  --set=migrator_password="$DB_MIGRATOR_PASSWORD" \
  --set=audit_password="$DB_AUDIT_PASSWORD" \
  --set=backup_password="$DB_BACKUP_PASSWORD" \
  --file=/docker-entrypoint-initdb.d/020-roles.sql.tmpl
