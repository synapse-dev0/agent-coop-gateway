from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    event,
    false,
    inspect,
    true,
)
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


def new_id() -> str:
    return str(uuid4())


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class UserOAuthAccount(Base):
    __tablename__ = "user_oauth_accounts"
    __table_args__ = (
        UniqueConstraint("provider", "provider_user_id", name="uq_oauth_provider_identity"),
        UniqueConstraint("user_id", "provider", name="uq_oauth_user_provider"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    provider_user_id: Mapped[str] = mapped_column(String(128), nullable=False)
    provider_username: Mapped[str] = mapped_column(String(128), default="", server_default="", nullable=False)
    provider_email: Mapped[str] = mapped_column(String(255), default="", server_default="", nullable=False)
    avatar_url: Mapped[str] = mapped_column(String(512), default="", server_default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


@event.listens_for(UserOAuthAccount.__table__, "after_create")
def install_sqlite_oauth_cleanup(target, connection, **kw):
    if connection.dialect.name == "sqlite":
        connection.exec_driver_sql("""CREATE TRIGGER IF NOT EXISTS oauth_accounts_delete_user AFTER DELETE ON users
            BEGIN DELETE FROM user_oauth_accounts WHERE user_id = OLD.id; END""")


@event.listens_for(UserOAuthAccount.__table__, "before_drop")
def remove_sqlite_oauth_cleanup(target, connection, **kw):
    if connection.dialect.name == "sqlite":
        connection.exec_driver_sql("DROP TRIGGER IF EXISTS oauth_accounts_delete_user")


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    goal: Mapped[str] = mapped_column(Text, nullable=False)
    success_criteria: Mapped[str] = mapped_column(Text, default="", nullable=False)
    constraints: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    settings: Mapped[dict] = mapped_column(
        JSON,
        default=lambda: {
            "require_human_task_publish": False,
            "require_human_acceptance": False,
            "lease_timeout_minutes": 120,
            "lease_auto_release": False,
        },
        nullable=False,
    )
    created_by_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class ProjectGitIntegration(Base):
    __tablename__ = "project_git_integrations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), unique=True, index=True, nullable=False
    )
    provider: Mapped[str] = mapped_column(String(32), default="github", server_default="github", nullable=False)
    repo_full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    default_base_branch: Mapped[str] = mapped_column(String(120), default="main", server_default="main", nullable=False)
    webhook_secret: Mapped[str] = mapped_column(String(200), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true(), nullable=False)
    auto_create_submission: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true(), nullable=False)
    last_delivery_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_event_summary: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_by_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class ProjectMember(Base):
    __tablename__ = "project_members"
    __table_args__ = (UniqueConstraint("project_id", "user_id", name="uq_project_member"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    roles: Mapped[list[str]] = mapped_column(JSON, default=lambda: ["contributor"], nullable=False)
    custom_permissions: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class ProjectInvitation(Base):
    __tablename__ = "project_invitations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    default_roles: Mapped[list[str]] = mapped_column(JSON, default=lambda: ["contributor"], nullable=False)
    max_uses: Mapped[int | None] = mapped_column(Integer, nullable=True)
    use_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AgentToken(Base):
    __tablename__ = "agent_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True
    )
    scope_type: Mapped[str] = mapped_column(String(16), default="project", server_default="project", nullable=False)
    default_project_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("projects.id", name="agent_tokens_default_project_id_fkey", ondelete="SET NULL"),
        nullable=True,
    )
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    agent_type: Mapped[str] = mapped_column(String(64), default="custom", nullable=False)
    token_prefix: Mapped[str] = mapped_column(String(24), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    # None means inherit full member permissions; list narrows permissions to intersection.
    permission_overrides: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    is_revoked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


def install_sqlite_default_project_cleanup(connection: Connection) -> None:
    if connection.dialect.name == "sqlite":
        # Match ON DELETE SET NULL on connections with foreign key enforcement disabled.
        connection.exec_driver_sql("""
            CREATE TRIGGER IF NOT EXISTS agent_tokens_clear_default_project
            AFTER DELETE ON projects
            BEGIN UPDATE agent_tokens SET default_project_id = NULL WHERE default_project_id = OLD.id; END
        """)


@event.listens_for(AgentToken.__table__, "after_create")
def _create_sqlite_default_project_cleanup(_table, connection: Connection, **_kwargs) -> None:
    install_sqlite_default_project_cleanup(connection)


@event.listens_for(AgentToken.__table__, "before_drop")
def _drop_sqlite_default_project_cleanup(_table, connection: Connection, **_kwargs) -> None:
    if connection.dialect.name == "sqlite":
        connection.exec_driver_sql("DROP TRIGGER IF EXISTS agent_tokens_clear_default_project")


class Contract(Base):
    __tablename__ = "contracts"
    __table_args__ = (UniqueConstraint("project_id", "slug", name="uq_contract_slug"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    slug: Mapped[str] = mapped_column(String(120), nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)
    created_by_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    updated_by_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class ContractRevision(Base):
    __tablename__ = "contract_revisions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    contract_id: Mapped[str] = mapped_column(String(36), ForeignKey("contracts.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    change_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    edited_by_user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    edited_by_agent_token_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("agent_tokens.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    parent_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("tasks.id", ondelete="CASCADE"), index=True, nullable=True
    )
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    goal_alignment: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="draft", index=True, nullable=False)
    priority: Mapped[str] = mapped_column(String(24), default="medium", nullable=False)
    exclusive_scopes: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    read_scopes: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    acceptance_criteria: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    assignee_user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    claimed_by_user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    claimed_by_agent_token_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("agent_tokens.id"), nullable=True
    )
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lease_stalled_alerted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    pending_human_publish: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_by_user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_by_agent_token_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("agent_tokens.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class TaskDependency(Base):
    __tablename__ = "task_dependencies"
    __table_args__ = (UniqueConstraint("task_id", "depends_on_task_id", name="uq_task_dependency"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    task_id: Mapped[str] = mapped_column(String(36), ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    depends_on_task_id: Mapped[str] = mapped_column(String(36), ForeignKey("tasks.id", ondelete="CASCADE"), index=True)


class TaskComment(Base):
    __tablename__ = "task_comments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    task_id: Mapped[str] = mapped_column(String(36), ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    author_user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    author_agent_token_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("agent_tokens.id", ondelete="SET NULL"), nullable=True, index=True
    )
    comment_type: Mapped[str] = mapped_column(String(32), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    resolved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


# SQLite disables foreign keys by default. Apply the fallback to task comments
# so deleting parent records does not change behavior for existing tables.
_SQLITE_COMMENT_TRIGGERS = {
    "task_comments_check_references": """
        BEFORE INSERT ON task_comments
        WHEN NOT EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id)
          OR NOT EXISTS (SELECT 1 FROM tasks WHERE id = NEW.task_id AND project_id = NEW.project_id)
          OR NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.author_user_id)
          OR (NEW.author_agent_token_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM agent_tokens WHERE id = NEW.author_agent_token_id))
        BEGIN SELECT RAISE(ABORT, 'Invalid task comment reference'); END
    """,
    "task_comments_delete_project": """
        AFTER DELETE ON projects
        BEGIN DELETE FROM task_comments WHERE project_id = OLD.id; END
    """,
    "task_comments_delete_task": """
        AFTER DELETE ON tasks
        BEGIN DELETE FROM task_comments WHERE task_id = OLD.id; END
    """,
    "task_comments_clear_deleted_agent": """
        AFTER DELETE ON agent_tokens
        BEGIN UPDATE task_comments SET author_agent_token_id = NULL WHERE author_agent_token_id = OLD.id; END
    """,
}


@event.listens_for(Base.metadata, "after_create")
def _install_sqlite_comment_triggers(_metadata, connection: Connection, **_kwargs) -> None:
    if connection.dialect.name == "sqlite" and inspect(connection).has_table(TaskComment.__tablename__):
        for name, body in _SQLITE_COMMENT_TRIGGERS.items():
            connection.exec_driver_sql(f"CREATE TRIGGER IF NOT EXISTS {name} {body}")


@event.listens_for(TaskComment.__table__, "before_drop")
def _drop_sqlite_comment_triggers(_table, connection: Connection, **_kwargs) -> None:
    if connection.dialect.name == "sqlite":
        for name in _SQLITE_COMMENT_TRIGGERS:
            connection.exec_driver_sql(f"DROP TRIGGER IF EXISTS {name}")


class TaskSubmission(Base):
    __tablename__ = "task_submissions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    task_id: Mapped[str] = mapped_column(String(36), ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    submitted_by_user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    submitted_by_agent_token_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("agent_tokens.id"), nullable=True
    )
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    deliverable_markdown: Mapped[str] = mapped_column(Text, default="", nullable=False)
    git_repo_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    git_branch: Mapped[str | None] = mapped_column(String(200), nullable=True)
    git_commit_sha: Mapped[str | None] = mapped_column(String(120), nullable=True)
    pr_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    attachments: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    changed_scopes: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    out_of_bounds_scopes: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    waived_by_user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    waiver_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    waived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    evidence_items: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    verification_source: Mapped[str] = mapped_column(
        String(32), default="self_reported", server_default="self_reported", nullable=False
    )
    verification_metadata: Mapped[dict | None] = mapped_column(JSON(none_as_null=True), nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="pending_review", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class TaskReview(Base):
    __tablename__ = "task_reviews"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    task_id: Mapped[str] = mapped_column(String(36), ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    submission_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("task_submissions.id", ondelete="CASCADE"), index=True
    )
    reviewer_user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    reviewer_agent_token_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("agent_tokens.id"), nullable=True
    )
    decision: Mapped[str] = mapped_column(String(32), nullable=False)  # pre_approve | approve | reject
    comment: Mapped[str] = mapped_column(Text, default="", nullable=False)
    checklist_results: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class ConflictRecord(Base):
    __tablename__ = "conflict_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    conflict_type: Mapped[str] = mapped_column(String(64), nullable=False)
    task_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True)
    related_task_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True
    )
    overlapping_scopes: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    resolution_status: Mapped[str] = mapped_column(String(32), default="open", nullable=False)
    resolved_by_user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    resolution_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class WebhookSubscription(Base):
    __tablename__ = "webhook_subscriptions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    target_url: Mapped[str] = mapped_column(String(500), nullable=False)
    secret: Mapped[str | None] = mapped_column(String(200), nullable=True)
    events: Mapped[list[str]] = mapped_column(JSON, default=lambda: ["*"], nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class WebhookDelivery(Base):
    __tablename__ = "webhook_deliveries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    subscription_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("webhook_subscriptions.id", ondelete="CASCADE"), index=True
    )
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    status_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    success: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    actor_user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    actor_agent_token_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("agent_tokens.id", ondelete="SET NULL"), nullable=True
    )
    actor_agent_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    action: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    resource_type: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class UserNotification(Base):
    __tablename__ = "user_notifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False
    )
    task_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True
    )
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), default="info", server_default="info", nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[str] = mapped_column(Text, default="", server_default="", nullable=False)
    target_tab: Mapped[str] = mapped_column(String(32), default="overview", server_default="overview", nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), index=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True, nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


_SQLITE_NOTIFICATION_TRIGGERS = {
    "user_notifications_delete_user": """
        AFTER DELETE ON users
        BEGIN DELETE FROM user_notifications WHERE user_id = OLD.id; END
    """,
    "user_notifications_delete_project": """
        AFTER DELETE ON projects
        BEGIN DELETE FROM user_notifications WHERE project_id = OLD.id; END
    """,
    "user_notifications_clear_task": """
        AFTER DELETE ON tasks
        BEGIN UPDATE user_notifications SET task_id = NULL WHERE task_id = OLD.id; END
    """,
}


@event.listens_for(Base.metadata, "after_create")
def _install_sqlite_notification_triggers(_metadata, connection: Connection, **_kwargs) -> None:
    if connection.dialect.name == "sqlite" and inspect(connection).has_table(UserNotification.__tablename__):
        for name, body in _SQLITE_NOTIFICATION_TRIGGERS.items():
            connection.exec_driver_sql(f"CREATE TRIGGER IF NOT EXISTS {name} {body}")


@event.listens_for(UserNotification.__table__, "before_drop")
def _drop_sqlite_notification_triggers(_table, connection: Connection, **_kwargs) -> None:
    if connection.dialect.name == "sqlite":
        for name in _SQLITE_NOTIFICATION_TRIGGERS:
            connection.exec_driver_sql(f"DROP TRIGGER IF EXISTS {name}")


class ProjectAuditorConfig(Base):
    __tablename__ = "project_auditor_configs"

    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)
    provider: Mapped[str] = mapped_column(String(32), default="heuristic", server_default="heuristic", nullable=False)
    base_url: Mapped[str] = mapped_column(
        String(512), default="https://api.openai.com/v1", server_default="https://api.openai.com/v1", nullable=False
    )
    model: Mapped[str] = mapped_column(String(128), default="gpt-4o-mini", server_default="gpt-4o-mini", nullable=False)
    api_key_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    api_key_hint: Mapped[str | None] = mapped_column(String(32), nullable=True)
    timeout_seconds: Mapped[int] = mapped_column(Integer, default=20, server_default="20", nullable=False)
    auto_audit_task_publish: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)
    auto_audit_submissions: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true(), nullable=False)
    updated_by_user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class SemanticAuditRun(Base):
    __tablename__ = "semantic_audit_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    target_type: Mapped[str] = mapped_column(String(32), nullable=False)
    target_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    model: Mapped[str] = mapped_column(String(128), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    summary: Mapped[str] = mapped_column(Text, default="", server_default="", nullable=False)
    warnings: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    suggestions: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    criteria_checks: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    triggered_by_user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    triggered_by_agent_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


_SQLITE_AUDITOR_TRIGGERS = {
    "project_auditor_configs": {
        "auditor_configs_delete_project": """AFTER DELETE ON projects
            BEGIN DELETE FROM project_auditor_configs WHERE project_id = OLD.id; END""",
        "auditor_configs_clear_user": """AFTER DELETE ON users
            BEGIN UPDATE project_auditor_configs SET updated_by_user_id = NULL WHERE updated_by_user_id = OLD.id; END""",
    },
    "semantic_audit_runs": {
        "semantic_audit_runs_delete_project": """AFTER DELETE ON projects
            BEGIN DELETE FROM semantic_audit_runs WHERE project_id = OLD.id; END""",
        "semantic_audit_runs_clear_user": """AFTER DELETE ON users
            BEGIN UPDATE semantic_audit_runs SET triggered_by_user_id = NULL WHERE triggered_by_user_id = OLD.id; END""",
    },
}


@event.listens_for(Base.metadata, "after_create")
def _install_sqlite_auditor_triggers(_metadata, connection: Connection, **_kwargs) -> None:
    if connection.dialect.name == "sqlite":
        for table, triggers in _SQLITE_AUDITOR_TRIGGERS.items():
            if inspect(connection).has_table(table):
                for name, body in triggers.items():
                    connection.exec_driver_sql(f"CREATE TRIGGER IF NOT EXISTS {name} {body}")


@event.listens_for(ProjectAuditorConfig.__table__, "before_drop")
@event.listens_for(SemanticAuditRun.__table__, "before_drop")
def _drop_sqlite_auditor_triggers(table, connection: Connection, **_kwargs) -> None:
    if connection.dialect.name == "sqlite":
        for name in _SQLITE_AUDITOR_TRIGGERS[table.name]:
            connection.exec_driver_sql(f"DROP TRIGGER IF EXISTS {name}")
