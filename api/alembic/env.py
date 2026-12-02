import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool
from sqlalchemy.engine import URL

config = context.config
if config.config_file_name:
    fileConfig(config.config_file_name)


def database_url():
    return URL.create(
        "postgresql+psycopg",
        username=os.environ.get("DB_MIGRATOR_USER", "tva_migrator"),
        password=os.environ.get("DB_MIGRATOR_PASSWORD", ""),
        host=os.environ.get("POSTGRES_HOST", "db"),
        port=int(os.environ.get("POSTGRES_PORT", "5432")),
        database=os.environ.get("POSTGRES_DB", "app_tva_dev"),
    )


def run_migrations_offline():
    context.configure(
        url=database_url(), literal_binds=True, dialect_opts={"paramstyle": "named"}
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online():
    section = config.get_section(config.config_ini_section) or {}
    section["sqlalchemy.url"] = database_url().render_as_string(hide_password=False)
    connectable = engine_from_config(
        section, prefix="sqlalchemy.", poolclass=pool.NullPool
    )
    with connectable.connect() as connection:
        connection.exec_driver_sql("SET ROLE tva_schema_owner")
        # SQLAlchemy 2 ouvre une transaction implicite dès la première requête. Sans ce commit,
        # Alembic croit être dans une transaction externe, ne valide rien, et tout est annulé à la
        # fermeture de la connexion. SET ROLE (niveau session) reste actif après le commit.
        connection.commit()
        context.configure(connection=connection, compare_type=True)
        with context.begin_transaction():
            context.run_migrations()
        if connection.in_transaction():
            connection.commit()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
