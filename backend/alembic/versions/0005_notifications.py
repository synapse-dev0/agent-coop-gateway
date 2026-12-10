"""Add the per-user notification inbox."""

import sqlalchemy as sa

from alembic import op

revision = "0005_notifications"
down_revision = "0004_github_integration"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_notifications",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("task_id", sa.String(36), sa.ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True),
        sa.Column("event_type", sa.String(64), nullable=False),
        sa.Column("severity", sa.String(16), server_default="info", nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("message", sa.Text(), server_default="", nullable=False),
        sa.Column("target_tab", sa.String(32), server_default="overview", nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("is_read", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
    )
    for column in ("user_id", "project_id", "is_read", "created_at"):
        op.create_index(f"ix_user_notifications_{column}", "user_notifications", [column])

    if op.get_bind().dialect.name == "sqlite":
        op.execute("""CREATE TRIGGER user_notifications_delete_user AFTER DELETE ON users
            BEGIN DELETE FROM user_notifications WHERE user_id = OLD.id; END""")
        op.execute("""CREATE TRIGGER user_notifications_delete_project AFTER DELETE ON projects
            BEGIN DELETE FROM user_notifications WHERE project_id = OLD.id; END""")
        op.execute("""CREATE TRIGGER user_notifications_clear_task AFTER DELETE ON tasks
            BEGIN UPDATE user_notifications SET task_id = NULL WHERE task_id = OLD.id; END""")


def downgrade() -> None:
    if op.get_bind().dialect.name == "sqlite":
        for name in (
            "user_notifications_delete_user",
            "user_notifications_delete_project",
            "user_notifications_clear_task",
        ):
            op.execute(f"DROP TRIGGER IF EXISTS {name}")
    for column in ("created_at", "is_read", "project_id", "user_id"):
        op.drop_index(f"ix_user_notifications_{column}", table_name="user_notifications")
    op.drop_table("user_notifications")
