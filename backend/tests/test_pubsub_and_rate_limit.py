"""Production contract tests using real TCP streams and isolated ASGI apps."""
import asyncio
import json
from contextlib import asynccontextmanager

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

import app.database as database_mod
from app.config import settings


class FakeRedis:
    def __init__(self):
        self.clients = set()
        self.subscribers = {}
        self.commands = []
        self.counts = {}
        self.denied = set()

    async def handle(self, reader, writer):
        self.clients.add(writer)
        try:
            while True:
                line = await reader.readline()
                if not line:
                    break
                assert line.startswith(b"*")
                parts = []
                for _ in range(int(line[1:])):
                    size = int((await reader.readline())[1:])
                    parts.append((await reader.readexactly(size + 2))[:-2].decode())
                self.commands.append(parts)
                cmd, *args = parts
                if cmd in self.denied:
                    writer.write(b"-NOPERM command denied\r\n")
                elif cmd in {"AUTH", "SELECT", "MULTI"}:
                    writer.write(b"+OK\r\n")
                elif cmd == "PING":
                    writer.write(b"+PONG\r\n")
                elif cmd == "SUBSCRIBE":
                    for i, channel in enumerate(args):
                        self.subscribers.setdefault(channel, set()).add(writer)
                        self.array(writer, ["subscribe", channel, i + 1])
                elif cmd == "PUBLISH":
                    targets = self.subscribers.get(args[0], set()).copy()
                    for target in targets:
                        self.array(target, ["message", *args])
                    writer.write(f":{len(targets)}\r\n".encode())
                elif cmd == "INCR":
                    self.counts[args[0]] = self.counts.get(args[0], 0) + 1
                    writer.write(f":{self.counts[args[0]]}\r\n".encode())
                elif cmd == "PEXPIRE":
                    writer.write(b":1\r\n")
                elif cmd == "PTTL":
                    writer.write(b":60000\r\n")
                else:
                    writer.write(b"-ERR unsupported\r\n")
                await writer.drain()
        except (ConnectionError, asyncio.IncompleteReadError):
            pass
        finally:
            self.clients.discard(writer)
            for targets in self.subscribers.values():
                targets.discard(writer)
            writer.close()
            await writer.wait_closed()

    @staticmethod
    def array(writer, values):
        data = f"*{len(values)}\r\n".encode()
        for value in values:
            if isinstance(value, int):
                data += f":{value}\r\n".encode()
            else:
                value = value.encode()
                data += f"${len(value)}\r\n".encode() + value + b"\r\n"
        writer.write(data)

    @asynccontextmanager
    async def running(self):
        server = await asyncio.start_server(self.handle, "127.0.0.1", 0)
        self.url = f"redis://user:p%40ss@127.0.0.1:{server.sockets[0].getsockname()[1]}/2"
        try:
            yield self
        finally:
            server.close()
            await server.wait_closed()
            for writer in self.clients.copy():
                writer.close()
            await asyncio.sleep(0)


async def eventually(predicate):
    async with asyncio.timeout(3):
        while not predicate():
            await asyncio.sleep(0.01)


async def test_cross_replica_both_channels_no_echo_and_reconnect():
    from app.domain.events import ProjectEventBroker
    from app.domain.notifications import UserNotificationBroker
    from app.domain.pubsub import PubSubBridge

    async with FakeRedis().running() as redis:
        projects = [ProjectEventBroker(), ProjectEventBroker()]
        users = [UserNotificationBroker(), UserNotificationBroker()]
        bridges = [PubSubBridge(redis.url, projects[i], users[i]) for i in range(2)]
        queues = [broker.subscribe("key") for broker in projects + users]
        try:
            for bridge in bridges:
                await bridge.start()
            await eventually(lambda: all(b.connected for b in bridges))
            projects[0].publish_nowait("key", {"event": "project"})
            users[1].publish_nowait("key", {"event": "notification"})
            for i, queue in enumerate(queues):
                assert await asyncio.wait_for(queue.get(), 2) == {"event": "project" if i < 2 else "notification"}
            await asyncio.sleep(0.05)
            assert all(q.empty() for q in queues)
            assert ["AUTH", "user", "p@ss"] in redis.commands
            assert ["SELECT", "2"] in redis.commands
            assert len([c for c in redis.commands if c[0] == "PUBLISH"]) == 2
            for targets in list(redis.subscribers.values()):
                for writer in targets.copy():
                    writer.close()
            await eventually(lambda: not all(b.connected for b in bridges))
            await eventually(lambda: all(b.connected for b in bridges))
            projects[1].publish_nowait("key", {"event": "reconnected"})
            assert await asyncio.wait_for(queues[0].get(), 2) == {"event": "reconnected"}
            # Invalid external messages must not terminate the subscription loop.
            from app.domain.pubsub import RedisClient
            client = RedisClient(redis.url)
            await client.execute("PUBLISH", "coop:pubsub:project_events", json.dumps([]))
            projects[1].publish_nowait("key", {"event": "still-alive"})
            assert await asyncio.wait_for(queues[0].get(), 2) == {"event": "still-alive"}
        finally:
            for bridge in bridges:
                await bridge.stop()
        assert not any(b.connected for b in bridges)


@pytest.mark.parametrize("url", ["", "redis://127.0.0.1:1/0", "invalid://bad"])
async def test_pubsub_fail_open(url):
    from app.domain.events import ProjectEventBroker
    from app.domain.notifications import UserNotificationBroker
    from app.domain.pubsub import PubSubBridge

    broker, notifications = ProjectEventBroker(), UserNotificationBroker()
    bridge = PubSubBridge(url, broker, notifications)
    queue = broker.subscribe("p")
    await bridge.start()
    try:
        broker.publish_nowait("p", {"event": "local"})
        assert queue.get_nowait() == {"event": "local"}
        await asyncio.sleep(0.05)
    finally:
        await bridge.stop()


@pytest.fixture(autouse=True)
def isolate_settings(monkeypatch):
    monkeypatch.setitem(settings.__dict__, "redis_url", "")
    monkeypatch.setitem(settings.__dict__, "rate_limit_enabled", True)
    for name in ("default", "auth", "webhook"):
        monkeypatch.setitem(settings.__dict__, f"rate_limit_{name}_rpm", 2)
    monkeypatch.setitem(settings.__dict__, "rate_limit_trust_proxy_headers", False)


@asynccontextmanager
async def limited_client():
    from app.domain.rate_limit import RateLimitMiddleware
    app = FastAPI()
    app.add_middleware(RateLimitMiddleware)

    @app.api_route('/{path:path}', methods=['GET', 'POST', 'OPTIONS'])
    async def echo(path: str):
        return {"path": path}

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client


@pytest.mark.parametrize("method,path,bucket", [
    ("POST", "/api/v1/auth/login", "auth"),
    ("POST", "/api/v1/auth/register", "auth"),
    ("POST", "/api/v1/auth/oauth/exchange", "auth"),
    ("POST", "/api/v1/demos/quick-login", "auth"),
    ("GET", "/api/v1/auth/oauth/github/authorize", "auth"),
    ("GET", "/api/v1/auth/oauth/gitlab/callback", "auth"),
    ("POST", "/api/v1/projects/p/git-webhooks/github", "webhook"),
    ("GET", "/api/v1/projects", "api"),
    ("POST", "/mcp", "api"),
])
async def test_layered_limits(method, path, bucket):
    async with limited_client() as client:
        first = await client.request(method, path)
        assert first.headers["X-RateLimit-Limit"] == "2"
        assert first.headers["X-RateLimit-Remaining"] == "1"
        assert int(first.headers["X-RateLimit-Reset"]) > 0
        assert (await client.request(method, path)).status_code == 200
        limited = await client.request(method, path)
        assert limited.status_code == 429
        assert limited.json() == {"detail": "Rate limit exceeded", "retry_after_seconds": int(limited.headers["Retry-After"]), "bucket": bucket}
        assert 1 <= int(limited.headers["Retry-After"]) <= 60


@pytest.mark.parametrize("method,path", [
    ("GET", "/health"), ("GET", "/health/ready"),
    ("OPTIONS", "/api/v1/projects"), ("GET", "/api/v1/projects/p/events"),
    ("GET", "/api/v1/notifications/stream"),
])
async def test_exemptions(method, path):
    async with limited_client() as client:
        for _ in range(4):
            response = await client.request(method, path)
            assert response.status_code == 200
            assert "X-RateLimit-Limit" not in response.headers


async def test_proxy_tokens_bucket_isolation_and_reset(monkeypatch):
    from app.domain.rate_limit import reset_rate_limiter
    async with limited_client() as client:
        for _ in range(2):
            await client.get("/api/v1/projects")
        assert (await client.get("/api/v1/projects", headers={"X-Forwarded-For": "1.2.3.4"})).status_code == 429
        monkeypatch.setattr(settings, "rate_limit_trust_proxy_headers", True)
        assert (await client.get("/api/v1/projects", headers={"X-Forwarded-For": "1.2.3.4, 5.6.7.8"})).status_code == 200
        assert (await client.get("/api/v1/projects", headers={"Authorization": "Bearer other"})).status_code == 200
        assert (await client.post("/api/v1/auth/login")).status_code == 200
        assert (await client.post("/api/v1/projects/p/git-webhooks/github")).status_code == 200
        reset_rate_limiter()
        assert (await client.get("/api/v1/projects")).status_code == 200
        monkeypatch.setattr(settings, "rate_limit_enabled", False)
        for _ in range(3):
            assert (await client.get("/api/v1/projects")).status_code == 200


async def test_redis_shared_limit_and_failure_fallback(monkeypatch):
    async with FakeRedis().running() as redis:
        monkeypatch.setattr(settings, "redis_url", redis.url)
        async with limited_client() as first, limited_client() as second:
            assert (await first.get("/api/v1/projects")).status_code == 200
            assert (await second.get("/api/v1/projects")).status_code == 200
            assert (await first.get("/api/v1/projects")).status_code == 429
            assert any(c[0] == "PEXPIRE" for c in redis.commands)
        monkeypatch.setattr(settings, "redis_url", "redis://127.0.0.1:1")
        async with limited_client() as client:
            assert (await client.get("/api/v1/projects")).status_code == 200
            assert (await client.get("/api/v1/projects")).status_code == 200
            assert (await client.get("/api/v1/projects")).status_code == 429


async def test_cors_on_429(client):
    for _ in range(3):
        response = await client.get("/api/v1/projects", headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 429
    assert response.headers["Access-Control-Allow-Origin"] == "http://localhost:3000"
    assert "Retry-After" in response.headers["Access-Control-Expose-Headers"]


async def stamp_test_database():
    async with database_mod.async_session_factory() as db:
        await db.execute(text("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)"))
        await db.execute(text("INSERT INTO alembic_version VALUES ('0007_oauth_accounts')"))
        await db.commit()


async def test_readiness_database_revision_and_redis(client, monkeypatch):
    assert (await client.get("/health/ready")).status_code == 503
    await stamp_test_database()
    ready = await client.get("/health/ready")
    assert ready.status_code == 200
    assert ready.json() == {"status": "ready", "database": "ok", "redis": "disabled", "alembic_revision": "0007_oauth_accounts"}
    async with FakeRedis().running() as redis:
        monkeypatch.setattr(settings, "redis_url", redis.url)
        assert (await client.get("/health/ready")).json()["redis"] == "ok"
    monkeypatch.setattr(settings, "redis_url", "redis://127.0.0.1:1")
    degraded = await client.get("/health/ready")
    assert degraded.status_code == 503
    assert degraded.json()["redis"] == "error"
    assert (await client.get("/health")).json() == {"status": "ok", "service": settings.app_name}


async def test_status_human_only_and_stable_warnings(client, monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_default_rpm", 300)
    assert (await client.get("/api/v1/system/status")).status_code == 401
    for token in ("acg_test", "acgu_test"):
        assert (await client.get("/api/v1/system/status", headers={"Authorization": f"Bearer {token}"})).status_code == 403
    registration = await client.post("/api/v1/auth/register", json={"email": "status@example.com", "password": "password123", "display_name": "Status"})
    headers = {"Authorization": f"Bearer {registration.json()['access_token']}"}
    await stamp_test_database()
    status = (await client.get("/api/v1/system/status", headers=headers)).json()
    assert status["version"] == "1.1.0"
    assert status["database"] == {"dialect": "sqlite", "connected": True, "alembic_revision": "0007_oauth_accounts"}
    assert status["pubsub"]["mode"] == "memory"
    assert status["pubsub"]["connected"] is True
    assert len(status["pubsub"]["instance_id"]) == 32
    assert status["security"]["warnings"] == ["default_jwt_secret", "demo_enabled"]
    monkeypatch.setattr(settings, "rate_limit_enabled", False)
    monkeypatch.setattr(settings, "redis_url", "redis://127.0.0.1:1")
    status = (await client.get("/api/v1/system/status", headers=headers)).json()
    assert status["security"]["warnings"] == ["default_jwt_secret", "demo_enabled", "redis_disconnected", "rate_limit_disabled"]
    assert status["rate_limit"]["backend"] == "memory"


async def test_lifespan_starts_and_stops_bridge(monkeypatch):
    from app.main import create_app

    async def initialized():
        pass

    monkeypatch.setattr("app.main.init_db", initialized)
    async with FakeRedis().running() as redis:
        monkeypatch.setattr(settings, "redis_url", redis.url)
        app = create_app()
        async with app.router.lifespan_context(app):
            await eventually(lambda: app.state.pubsub_bridge.connected)
        assert app.state.pubsub_bridge.connected is False
        assert not redis.subscribers.get("coop:pubsub:project_events") or all(
            writer.is_closing() for writer in redis.subscribers["coop:pubsub:project_events"]
        )


async def test_readiness_database_connection_failure(client, monkeypatch):
    from sqlalchemy.ext.asyncio import AsyncSession

    async def unavailable(*args, **kwargs):
        raise ConnectionError("internal connection credentials must stay private")

    monkeypatch.setattr(AsyncSession, "execute", unavailable)
    response = await client.get("/health/ready")
    assert response.status_code == 503
    assert response.json() == {"status": "degraded", "database": "error", "redis": "disabled", "alembic_revision": None}
    assert "credentials" not in response.text


async def test_fixed_window_resets_and_memory_is_bounded(monkeypatch):
    from app.domain import rate_limit
    from app.domain.rate_limit import RateLimitMiddleware

    now = [120.0]
    monkeypatch.setattr(rate_limit.time, "time", lambda: now[0])
    async with limited_client() as client:
        for _ in range(2):
            assert (await client.get("/api/v1/projects")).status_code == 200
        assert (await client.get("/api/v1/projects")).status_code == 429
        now[0] = 180.0
        response = await client.get("/api/v1/projects")
        assert response.status_code == 200
        assert response.headers["X-RateLimit-Remaining"] == "1"

    async def app(scope, receive, send):
        pass

    limiter = RateLimitMiddleware(app)
    for i in range(10005):
        scope = {"type": "http", "path": "/api/v1/projects", "method": "GET", "headers": [], "client": (str(i), 0)}
        await limiter(scope, None, None)
    assert len(limiter.windows) <= 10000


async def test_webhook_project_and_auth_identity_isolation():
    async with limited_client() as client:
        for _ in range(2):
            await client.post("/api/v1/projects/one/git-webhooks/github")
            await client.post("/api/v1/auth/login")
        assert (await client.post("/api/v1/projects/one/git-webhooks/github")).status_code == 429
        assert (await client.post("/api/v1/projects/two/git-webhooks/github")).status_code == 200
        # Rotating tokens does not bypass the IP-based authentication bucket.
        assert (await client.post("/api/v1/auth/register", headers={"Authorization": "Bearer rotating"})).status_code == 429


async def test_status_reports_actual_limiter_fallback(client, monkeypatch):
    from app.domain.pubsub import RedisClient

    registration = await client.post("/api/v1/auth/register", json={"email": "fallback@example.com", "password": "password123", "display_name": "Fallback"})
    headers = {"Authorization": f"Bearer {registration.json()['access_token']}"}
    # Redis can accept PING while its ACL denies counters.
    execute_many = RedisClient.execute_many

    async def restricted(self, commands):
        if commands[0][0] == "INCR":
            raise PermissionError("counter ACL denied")
        return await execute_many(self, commands)

    async with FakeRedis().running() as redis:
        monkeypatch.setattr(settings, "redis_url", redis.url)
        monkeypatch.setattr(RedisClient, "execute_many", restricted)
        response = await client.get("/api/v1/system/status", headers=headers)
        assert response.status_code == 200
        assert response.json()["rate_limit"]["backend"] == "memory"


@pytest.mark.parametrize("payload,want", [
    (b"+OK\r\n", "OK"), (b":42\r\n", 42), (b"$-1\r\n", None),
    (b"*2\r\n$3\r\nfoo\r\n:7\r\n", ["foo", 7]),
])
async def test_resp_parser(payload, want):
    from app.domain.pubsub import read_response
    reader = asyncio.StreamReader()
    reader.feed_data(payload)
    reader.feed_eof()
    assert await read_response(reader) == want


@pytest.mark.parametrize("payload", [b"-ERR denied\r\n", b"$99999999\r\n", b"?bad\r\n", b"$3\r\nfoo!!", b""])
async def test_resp_rejects_errors_and_malformed_frames(payload):
    from app.domain.pubsub import RedisError, read_response
    reader = asyncio.StreamReader()
    reader.feed_data(payload)
    reader.feed_eof()
    with pytest.raises(RedisError):
        await read_response(reader)


async def test_publish_failure_is_visible_and_recovers_without_losing_local_events():
    from app.domain.events import ProjectEventBroker
    from app.domain.notifications import UserNotificationBroker
    from app.domain.pubsub import PubSubBridge

    async with FakeRedis().running() as redis:
        broker = ProjectEventBroker()
        bridge = PubSubBridge(redis.url, broker, UserNotificationBroker())
        queue = broker.subscribe("p")
        await bridge.start()
        try:
            await eventually(lambda: bridge.connected)
            redis.denied.add("PUBLISH")
            broker.publish_nowait("p", {"event": "denied"})
            assert queue.get_nowait() == {"event": "denied"}
            await eventually(lambda: not bridge.connected)
            redis.denied.clear()
            broker.publish_nowait("p", {"event": "recovered"})
            assert queue.get_nowait() == {"event": "recovered"}
            await eventually(lambda: bridge.connected)
        finally:
            await bridge.stop()


async def test_late_redis_success_clears_failure_cooldown(monkeypatch):
    from app.domain.pubsub import RedisClient
    from app.domain.rate_limit import RateLimitMiddleware

    monkeypatch.setattr(settings, "redis_url", "redis://test")
    attempts = 0
    entered = asyncio.Event()
    release = asyncio.Event()

    async def interleaved(self, commands):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            await entered.wait()
            raise ConnectionError("first connection fails")
        if attempts == 2:
            entered.set()
            await release.wait()
        return [1, 1, 60000]

    monkeypatch.setattr(RedisClient, "execute_many", interleaved)

    async def app(scope, receive, send):
        pass

    limiter = RateLimitMiddleware(app)
    scope = {"type": "http", "path": "/api/v1/projects", "method": "GET", "headers": [], "client": ("client", 0)}
    failed = asyncio.create_task(limiter(scope, None, None))
    succeeded = asyncio.create_task(limiter(scope, None, None))
    await failed
    assert limiter.redis_connected is False
    release.set()
    await succeeded
    assert limiter.redis_connected is True
    await limiter(scope, None, None)
    assert attempts == 3  # A later success must actually re-enable Redis requests.
