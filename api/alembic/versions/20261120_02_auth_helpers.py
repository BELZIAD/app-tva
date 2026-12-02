"""Authentication helpers the runtime role needs under row level security.

Revision ID: 20261120_02
Revises: 20261118_01
"""
from alembic import op

revision = "20261120_02"
down_revision = "20261118_01"
branch_labels = None
depends_on = None

UP = [
    """
CREATE FUNCTION app_session_user(input_hash BYTEA) RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    SELECT s.user_id
    FROM public.auth_sessions s
    JOIN public.app_users u ON u.id = s.user_id
    WHERE s.token_hash = input_hash
      AND s.revoked_at IS NULL
      AND s.expires_at > clock_timestamp()
      AND u.is_active
$$
""",
    """
CREATE FUNCTION app_register_login_failure(target UUID, max_failures INTEGER, lock_minutes INTEGER)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    UPDATE public.app_users
    SET failed_login_count = failed_login_count + 1,
        locked_until = CASE WHEN failed_login_count + 1 >= max_failures
                            THEN clock_timestamp() + make_interval(mins => lock_minutes)
                            ELSE locked_until END
    WHERE id = target
$$
""",
    """
CREATE FUNCTION app_register_login_success(target UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    UPDATE public.app_users SET failed_login_count = 0, locked_until = NULL WHERE id = target
$$
""",
    "REVOKE ALL ON FUNCTION app_session_user(BYTEA), app_register_login_failure(UUID, INTEGER, INTEGER), app_register_login_success(UUID) FROM PUBLIC",
    "GRANT EXECUTE ON FUNCTION app_session_user(BYTEA), app_register_login_failure(UUID, INTEGER, INTEGER), app_register_login_success(UUID) TO tva_app",
]

DOWN = [
    "DROP FUNCTION IF EXISTS app_register_login_success(UUID)",
    "DROP FUNCTION IF EXISTS app_register_login_failure(UUID, INTEGER, INTEGER)",
    "DROP FUNCTION IF EXISTS app_session_user(BYTEA)",
]



def _execute_raw(connection, statement):
    """Exécute le SQL tel quel : sans paramètres, psycopg n'interprète pas les « % »
    (RAISE EXCEPTION '... %', format('%I', ...)) comme des marqueurs de paramètres."""
    cursor = connection.connection.driver_connection.cursor()
    try:
        cursor.execute(statement)
    finally:
        cursor.close()


def upgrade():
    connection = op.get_bind()
    for statement in UP:
        _execute_raw(connection, statement)


def downgrade():
    connection = op.get_bind()
    for statement in DOWN:
        _execute_raw(connection, statement)
