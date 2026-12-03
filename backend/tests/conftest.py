import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

import app.database as database_mod
from app.database import Base, make_engine
from app.main import create_app


@pytest_asyncio.fixture
async def test_app(tmp_path):
    db_file = tmp_path / "test_coop.db"
    test_engine = make_engine(f"sqlite+aiosqlite:///{db_file}")
    test_session_factory = async_sessionmaker(test_engine, expire_on_commit=False, class_=AsyncSession)

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    old_factory = database_mod.async_session_factory
    database_mod.async_session_factory = test_session_factory

    fresh_app = create_app()

    async def override_get_db():
        async with test_session_factory() as session:
            yield session

    fresh_app.dependency_overrides[database_mod.get_db] = override_get_db
    try:
        yield fresh_app
    finally:
        fresh_app.dependency_overrides.clear()
        database_mod.async_session_factory = old_factory
        await test_engine.dispose()


@pytest_asyncio.fixture
async def client(test_app):
    transport = ASGITransport(app=test_app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac
