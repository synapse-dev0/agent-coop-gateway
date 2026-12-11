from collections.abc import AsyncGenerator, Callable
from pathlib import Path

from alembic.config import Config
from sqlalchemy import Connection, inspect
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from alembic import command
from app.config import settings

ALEMBIC_INI = Path(__file__).resolve().parent.parent / "alembic.ini"


class Base(DeclarativeBase):
    pass


def normalize_database_url(url: str) -> str:
    if url.startswith("postgres://"):
        return "postgresql+asyncpg://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        return "postgresql+asyncpg://" + url[len("postgresql://") :]
    if url.startswith("sqlite://"):
        return "sqlite+aiosqlite://" + url[len("sqlite://") :]
    return url


def make_engine(database_url: str | None = None) -> AsyncEngine:
    url = normalize_database_url(database_url or settings.database_url)
    connect_args = {}
    if url.startswith("sqlite"):
        connect_args = {"check_same_thread": False}
    return create_async_engine(url, echo=False, future=True, connect_args=connect_args)


engine = make_engine()
async_session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with async_session_factory() as session:
        yield session


def run_migration_transaction(connection: Connection, migrate: Callable[[Connection], None]) -> None:
    sqlite = connection.dialect.name == "sqlite"
    foreign_keys_enabled = sqlite and connection.exec_driver_sql("PRAGMA foreign_keys").scalar()
    if sqlite:
        if foreign_keys_enabled:
            # SQLite batch mode replaces the table. Keep referencing rows in place.
            connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        connection.commit()
    try:
        with connection.begin():
            if sqlite:
                # Acquire the write lock before inspecting revisions and make DDL transactional.
                connection.exec_driver_sql("BEGIN IMMEDIATE")
            elif connection.dialect.name == "postgresql":
                connection.exec_driver_sql("SELECT pg_advisory_xact_lock(40604, 1)")
            migrate(connection)
    finally:
        if foreign_keys_enabled:
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")
            connection.commit()


def _initialize_schema(connection: Connection) -> None:
    config = Config(str(ALEMBIC_INI))
    config.attributes["connection"] = connection
    inspector = inspect(connection)
    if not inspector.has_table("alembic_version") and inspector.has_table("agent_tokens"):
        token_columns = {column["name"] for column in inspector.get_columns("agent_tokens")}
        submission_columns = {column["name"] for column in inspector.get_columns("task_submissions")}
        has_verification = "verification_source" in submission_columns
        verification_revision = (
            "0004_github_integration"
            if inspector.has_table("project_git_integrations")
            else "0003_submission_cli_verification"
        )
        if inspector.has_table("user_notifications") and inspector.has_table("project_git_integrations"):
            verification_revision = "0005_notifications"
        if inspector.has_table("project_auditor_configs") and inspector.has_table("semantic_audit_runs"):
            verification_revision = "0006_semantic_auditor"
        if inspector.has_table("user_oauth_accounts"):
            verification_revision = "0007_oauth_accounts"
        if "scope_type" in token_columns:
            from app.models import install_sqlite_default_project_cleanup

            install_sqlite_default_project_cleanup(connection)
            command.stamp(config, verification_revision if has_verification else "0002_user_scoped_agent_tokens")
        else:
            command.stamp(config, "0001_v03_baseline")
            if has_verification:
                # create_all can add current tables alongside a legacy agent_tokens table.
                command.upgrade(config, "0002_user_scoped_agent_tokens")
                command.stamp(config, verification_revision)
    command.upgrade(config, "head")


async def init_db(target_engine: AsyncEngine | None = None) -> None:
    settings.ensure_dirs()
    eng = target_engine or engine
    async with eng.connect() as conn:
        await conn.run_sync(run_migration_transaction, _initialize_schema)
