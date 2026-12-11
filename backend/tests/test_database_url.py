from app.database import normalize_database_url


def test_normalize_database_url():
    assert normalize_database_url("postgres://u:p@host:5432/db") == "postgresql+asyncpg://u:p@host:5432/db"
    assert normalize_database_url("postgresql://u:p@host:5432/db") == "postgresql+asyncpg://u:p@host:5432/db"
    assert (
        normalize_database_url("postgresql+asyncpg://u:p@host:5432/db")
        == "postgresql+asyncpg://u:p@host:5432/db"
    )
    assert normalize_database_url("sqlite:///./data/coop_gateway.db") == "sqlite+aiosqlite:///./data/coop_gateway.db"
    assert (
        normalize_database_url("sqlite+aiosqlite:///./data/coop_gateway.db")
        == "sqlite+aiosqlite:///./data/coop_gateway.db"
    )
