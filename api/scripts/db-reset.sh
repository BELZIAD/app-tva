#!/bin/sh
set -eu

if [ "${APP_ENV:-}" != "development" ] || [ "${POSTGRES_DB:-}" != "app_tva_dev" ]; then
  echo "Refusing db-reset: only APP_ENV=development and POSTGRES_DB=app_tva_dev are allowed." >&2
  exit 2
fi
if [ "${ALLOW_DB_RESET:-}" != "YES" ]; then
  echo "This drops all APP TVA schema data. Set ALLOW_DB_RESET=YES to proceed." >&2
  exit 2
fi
alembic downgrade base
alembic upgrade head
