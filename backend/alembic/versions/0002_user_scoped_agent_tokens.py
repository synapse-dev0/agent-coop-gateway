"""Add user-scoped agent tokens and a default project."""

import sqlalchemy as sa

from alembic import op

revision = "0002_user_scoped_agent_tokens"
down_revision = "0001_v03_baseline"
branch_labels = None
depends_on = None

DEFAULT_PROJECT_FK = "agent_tokens_default_project_id_fkey"


def _detach_sqlite_token_triggers() -> list[str]:
    if op.get_context().dialect.name != "sqlite":
        return []
    connection = op.get_bind()
    triggers = connection.exec_driver_sql(
        "SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' "
        "AND (tbl_name = 'agent_tokens' OR instr(lower(sql), 'agent_tokens') > 0)"
    ).all()
    # A referring trigger would keep SQLite from renaming the replacement table.
    for name, _ in triggers:
        quoted_name = connection.dialect.identifier_preparer.quote(name)
        connection.exec_driver_sql(f"DROP TRIGGER {quoted_name}")
    return [sql for _, sql in triggers]


def upgrade() -> None:
    triggers = _detach_sqlite_token_triggers()
    with op.batch_alter_table("agent_tokens") as batch:
        batch.alter_column("project_id", existing_type=sa.String(36), nullable=True)
        batch.add_column(sa.Column("scope_type", sa.String(16), server_default="project", nullable=False))
        batch.add_column(sa.Column("default_project_id", sa.String(36), nullable=True))
        batch.create_foreign_key(DEFAULT_PROJECT_FK, "projects", ["default_project_id"], ["id"], ondelete="SET NULL")
    for sql in triggers:
        op.get_bind().exec_driver_sql(sql)
    if op.get_context().dialect.name == "sqlite":
        op.execute("""
            CREATE TRIGGER IF NOT EXISTS agent_tokens_clear_default_project
            AFTER DELETE ON projects
            BEGIN UPDATE agent_tokens SET default_project_id = NULL WHERE default_project_id = OLD.id; END
        """)


def downgrade() -> None:
    if op.get_context().dialect.name == "sqlite":
        op.execute("DROP TRIGGER IF EXISTS agent_tokens_clear_default_project")
    triggers = _detach_sqlite_token_triggers()
    naming_convention = {"fk": "%(table_name)s_%(column_0_name)s_fkey"}
    with op.batch_alter_table("agent_tokens", naming_convention=naming_convention) as batch:
        batch.drop_constraint(DEFAULT_PROJECT_FK, type_="foreignkey")
        batch.drop_column("default_project_id")
        batch.drop_column("scope_type")
        batch.alter_column("project_id", existing_type=sa.String(36), nullable=False)
    for sql in triggers:
        op.get_bind().exec_driver_sql(sql)
