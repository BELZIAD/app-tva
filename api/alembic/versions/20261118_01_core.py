"""Initial APP TVA accounting schema and access controls.

Revision ID: 20261118_01
Revises:
"""
from pathlib import Path

from alembic import op

revision = "20261118_01"
down_revision = None
branch_labels = None
depends_on = None


def _statements(script: str):
    """Split SQL on semicolons outside strings, comments, and dollar blocks."""
    statements = []
    current = []
    quote = None
    dollar_tag = None
    line_comment = False
    block_depth = 0
    i = 0
    while i < len(script):
        char = script[i]
        pair = script[i : i + 2]
        if line_comment:
            current.append(char)
            if char == "\n":
                line_comment = False
        elif block_depth:
            current.append(char)
            if pair == "/*":
                current.append("*")
                block_depth += 1
                i += 1
            elif pair == "*/":
                current.append("/")
                block_depth -= 1
                i += 1
        elif dollar_tag:
            if script.startswith(dollar_tag, i):
                current.append(dollar_tag)
                i += len(dollar_tag) - 1
                dollar_tag = None
            else:
                current.append(char)
        elif quote:
            current.append(char)
            if char == quote:
                if i + 1 < len(script) and script[i + 1] == quote:
                    current.append(script[i + 1])
                    i += 1
                else:
                    quote = None
            elif char == "\\" and quote == "'" and i + 1 < len(script):
                current.append(script[i + 1])
                i += 1
        elif pair == "--":
            current.extend(pair)
            i += 1
            line_comment = True
        elif pair == "/*":
            current.extend(pair)
            i += 1
            block_depth = 1
        elif char in ("'", '"'):
            current.append(char)
            quote = char
        elif char == "$":
            end = script.find("$", i + 1)
            if end >= 0:
                candidate = script[i : end + 1]
                if all(c.isalnum() or c == "_" for c in candidate[1:-1]):
                    current.append(candidate)
                    i = end
                    dollar_tag = candidate
                else:
                    current.append(char)
            else:
                current.append(char)
        elif char == ";":
            statement = "".join(current).strip()
            if statement:
                statements.append(statement)
            current = []
        else:
            current.append(char)
        i += 1
    trailing = "".join(current).strip()
    if trailing:
        statements.append(trailing)
    return statements


def _run_file(filename: str):
    sql = Path(__file__).parents[1].joinpath("sql", filename).read_text(encoding="utf-8")
    connection = op.get_bind()
    for statement in _statements(sql):
        _execute_raw(connection, statement)



def _execute_raw(connection, statement):
    """Exécute le SQL tel quel : sans paramètres, psycopg n'interprète pas les « % »
    (RAISE EXCEPTION '... %', format('%I', ...)) comme des marqueurs de paramètres."""
    cursor = connection.connection.driver_connection.cursor()
    try:
        cursor.execute(statement)
    finally:
        cursor.close()


def upgrade():
    _run_file("001_core.sql")


def downgrade():
    _run_file("001_core_down.sql")
