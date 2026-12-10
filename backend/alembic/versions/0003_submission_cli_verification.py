"""Store CLI verification evidence on task submissions."""

import sqlalchemy as sa

from alembic import op

revision = "0003_submission_cli_verification"
down_revision = "0002_user_scoped_agent_tokens"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("task_submissions") as batch:
        batch.add_column(sa.Column("verification_source", sa.String(32), server_default="self_reported", nullable=False))
        batch.add_column(sa.Column("verification_metadata", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("task_submissions") as batch:
        batch.drop_column("verification_metadata")
        batch.drop_column("verification_source")
