"""Add external OAuth identities without changing existing users."""

import sqlalchemy as sa

from alembic import op

revision = "0007_oauth_accounts"
down_revision = "0006_semantic_auditor"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_oauth_accounts",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("provider", sa.String(32), nullable=False),
        sa.Column("provider_user_id", sa.String(128), nullable=False),
        sa.Column("provider_username", sa.String(128), server_default="", nullable=False),
        sa.Column("provider_email", sa.String(255), server_default="", nullable=False),
        sa.Column("avatar_url", sa.String(512), server_default="", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("provider", "provider_user_id", name="uq_oauth_provider_identity"),
        sa.UniqueConstraint("user_id", "provider", name="uq_oauth_user_provider"),
    )
    op.create_index("ix_user_oauth_accounts_user_id", "user_oauth_accounts", ["user_id"])
    if op.get_bind().dialect.name == "sqlite":
        op.execute("""CREATE TRIGGER IF NOT EXISTS oauth_accounts_delete_user AFTER DELETE ON users
            BEGIN DELETE FROM user_oauth_accounts WHERE user_id = OLD.id; END""")


def downgrade() -> None:
    if op.get_bind().dialect.name == "sqlite":
        op.execute("DROP TRIGGER IF EXISTS oauth_accounts_delete_user")
    op.drop_table("user_oauth_accounts")
