"""Add optional project semantic auditors and audit history."""

import sqlalchemy as sa

from alembic import op

revision = "0006_semantic_auditor"
down_revision = "0005_notifications"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "project_auditor_configs",
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("enabled", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("provider", sa.String(32), server_default="heuristic", nullable=False),
        sa.Column("base_url", sa.String(512), server_default="https://api.openai.com/v1", nullable=False),
        sa.Column("model", sa.String(128), server_default="gpt-4o-mini", nullable=False),
        sa.Column("api_key_encrypted", sa.Text(), nullable=True),
        sa.Column("api_key_hint", sa.String(32), nullable=True),
        sa.Column("timeout_seconds", sa.Integer(), server_default="20", nullable=False),
        sa.Column("auto_audit_task_publish", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("auto_audit_submissions", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("updated_by_user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "semantic_audit_runs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("target_type", sa.String(32), nullable=False),
        sa.Column("target_id", sa.String(36), nullable=False),
        sa.Column("provider", sa.String(32), nullable=False),
        sa.Column("model", sa.String(128), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("score", sa.Integer(), nullable=True),
        sa.Column("summary", sa.Text(), server_default="", nullable=False),
        sa.Column("warnings", sa.JSON(), nullable=False),
        sa.Column("suggestions", sa.JSON(), nullable=False),
        sa.Column("criteria_checks", sa.JSON(), nullable=False),
        sa.Column("triggered_by_user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("triggered_by_agent_name", sa.String(120), nullable=True),
        sa.Column("latency_ms", sa.Integer(), server_default="0", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    for column in ("project_id", "target_id", "created_at"):
        op.create_index(f"ix_semantic_audit_runs_{column}", "semantic_audit_runs", [column])

    if op.get_bind().dialect.name == "sqlite":
        op.execute("""CREATE TRIGGER auditor_configs_delete_project AFTER DELETE ON projects
            BEGIN DELETE FROM project_auditor_configs WHERE project_id = OLD.id; END""")
        op.execute("""CREATE TRIGGER auditor_configs_clear_user AFTER DELETE ON users
            BEGIN UPDATE project_auditor_configs SET updated_by_user_id = NULL WHERE updated_by_user_id = OLD.id; END""")
        op.execute("""CREATE TRIGGER semantic_audit_runs_delete_project AFTER DELETE ON projects
            BEGIN DELETE FROM semantic_audit_runs WHERE project_id = OLD.id; END""")
        op.execute("""CREATE TRIGGER semantic_audit_runs_clear_user AFTER DELETE ON users
            BEGIN UPDATE semantic_audit_runs SET triggered_by_user_id = NULL WHERE triggered_by_user_id = OLD.id; END""")


def downgrade() -> None:
    if op.get_bind().dialect.name == "sqlite":
        for name in (
            "auditor_configs_delete_project", "auditor_configs_clear_user",
            "semantic_audit_runs_delete_project", "semantic_audit_runs_clear_user",
        ):
            op.execute(f"DROP TRIGGER IF EXISTS {name}")
    op.drop_table("semantic_audit_runs")
    op.drop_table("project_auditor_configs")
