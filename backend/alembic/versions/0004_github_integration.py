"""Configure project-level GitHub integrations."""

import sqlalchemy as sa

from alembic import op

revision = "0004_github_integration"
down_revision = "0003_submission_cli_verification"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "project_git_integrations",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("provider", sa.String(32), server_default="github", nullable=False),
        sa.Column("repo_full_name", sa.String(255), nullable=False),
        sa.Column("default_base_branch", sa.String(120), server_default="main", nullable=False),
        sa.Column("webhook_secret", sa.String(200), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("auto_create_submission", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("last_delivery_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_event_summary", sa.String(300), nullable=True),
        sa.Column("created_by_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_project_git_integrations_project_id", "project_git_integrations", ["project_id"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_project_git_integrations_project_id", table_name="project_git_integrations")
    op.drop_table("project_git_integrations")
