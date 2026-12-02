"""PostgreSQL access. Every request runs in one transaction whose user/company
context is set transaction-locally, so row level security sees the verified IDs."""
from contextlib import contextmanager
from typing import Iterator
from uuid import UUID

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import settings

_pool: ConnectionPool | None = None


def get_pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            conninfo=(
                f"host={settings.postgres_host} port={settings.postgres_port} "
                f"dbname={settings.postgres_db} user={settings.db_app_user} "
                f"password={settings.db_app_password} connect_timeout=5"
            ),
            min_size=1,
            max_size=10,
            kwargs={"row_factory": dict_row},
            open=True,
        )
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def set_context(conn: Connection, user_id: UUID | None = None, company_id: UUID | None = None) -> None:
    conn.execute("SELECT set_config('app.user_id', %s, true)", (str(user_id) if user_id else "",))
    conn.execute("SELECT set_config('app.company_id', %s, true)", (str(company_id) if company_id else "",))


@contextmanager
def transaction(user_id: UUID | None = None, company_id: UUID | None = None) -> Iterator[Connection]:
    """Commit on success, roll back on any exception."""
    with get_pool().connection() as conn:
        set_context(conn, user_id, company_id)
        yield conn
