"""OAuth contract and security regressions; only upstream HTTP is mocked."""

import asyncio
from urllib.parse import parse_qs, urlparse

import httpx
import jwt
import pytest
from sqlalchemy import select

import app.database as database
from app.config import settings
from app.models import User
from app.security import verify_password

BASE = "/api/v1/auth/oauth"


def query(response):
    assert response.status_code == 302, response.text
    return {key: values[0] for key, values in parse_qs(urlparse(response.headers["location"]).query).items()}


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


async def register(client, email="owner@example.com"):
    response = await client.post("/api/v1/auth/register", json={
        "email": email, "display_name": "Owner", "password": "secret123",
    })
    assert response.status_code == 201
    assert response.json()["user"]["has_password"] is True
    return response.json()


@pytest.fixture(autouse=True)
def localhost_cors(monkeypatch):
    monkeypatch.setattr(settings, "cors_origins", "http://localhost:3100")


@pytest.fixture
def configured(monkeypatch, client):
    client.base_url = "https://gateway.example.com"
    for provider in ("github", "gitlab"):
        monkeypatch.setitem(settings.__dict__, f"{provider}_oauth_client_id", "client-id")
        monkeypatch.setitem(settings.__dict__, f"{provider}_oauth_client_secret", "client-secret")
    monkeypatch.setattr(settings, "public_base_url", "https://gateway.example.com")
    monkeypatch.setattr(settings, "frontend_base_url", "https://frontend.example.com")


@pytest.fixture
def upstream(monkeypatch):
    profile = {"id": 123, "login": "octocat", "username": "gitcat", "name": "OAuth User",
               "email": "owner@example.com", "confirmed_at": "2026-01-01T00:00:00Z",
               "avatar_url": "https://example.com/avatar.png"}
    emails = [{"email": "owner@example.com", "primary": True, "verified": True}]
    control = {"profile": profile, "emails": emails, "status": 200, "token": "upstream-secret"}

    def handle(request):
        if request.url.path.endswith(("/access_token", "/oauth/token")):
            return httpx.Response(control["status"], json={"access_token": control["token"]})
        if request.url.path.endswith("/user/emails"):
            return httpx.Response(control["status"], json=control["emails"])
        if request.url.path.endswith("/user"):
            return httpx.Response(control["status"], json=control["profile"])
        raise AssertionError(f"Unexpected upstream URL: {request.url}")

    original = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: original(
        **{**kwargs, "transport": httpx.MockTransport(handle)}))
    return control


async def callback(client, provider="github", headers=None, next_path="/projects"):
    if headers:
        start = await client.post(f"{BASE}/{provider}/link-url", headers=headers, json={"next": next_path})
        assert start.status_code == 200, start.text
        state = parse_qs(urlparse(start.json()["authorize_url"]).query)["state"][0]
    else:
        state = query(await client.get(f"{BASE}/{provider}/authorize", params={"next": next_path}))["state"]
    return await client.get(f"{BASE}/{provider}/callback", params={"state": state, "code": "valid-code"})


async def exchange(client, response):
    params = query(response)
    assert "ticket" in params, params
    assert "access_token" not in params
    assert "upstream-secret" not in response.headers["location"]
    result = await client.post(f"{BASE}/exchange", json={"ticket": params["ticket"]})
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    return result.json(), params


async def test_unconfigured_degrades_without_breaking_password_auth(client, monkeypatch):
    for provider in ("github", "gitlab"):
        monkeypatch.setitem(settings.__dict__, f"{provider}_oauth_client_id", " ")
        monkeypatch.setitem(settings.__dict__, f"{provider}_oauth_client_secret", "")
    response = await client.get(f"{BASE}/providers")
    assert response.status_code == 200
    assert response.json() == {"providers": [
        {"provider": "github", "label": "GitHub", "configured": False},
        {"provider": "gitlab", "label": "GitLab", "configured": False},
    ]}
    auth = await register(client)
    for provider in ("github", "gitlab"):
        assert (await client.get(f"{BASE}/{provider}/authorize")).status_code == 503
        assert (await client.post(f"{BASE}/{provider}/link-url", headers=bearer(auth["access_token"]))).status_code == 503
    login = await client.post("/api/v1/auth/login", json={"email": "owner@example.com", "password": "secret123"})
    assert login.status_code == 200
    assert login.json()["user"]["has_password"] is True


@pytest.mark.parametrize("password_hash", ["!oauth_only", "", "broken", "$2b$not-a-hash"])
def test_malformed_password_hash_fails_closed(password_hash):
    assert verify_password("anything", password_hash) is False


@pytest.mark.parametrize("provider,scope", [("github", "read:user user:email"), ("gitlab", "read_user")])
async def test_authorize_and_verified_email_link(client, configured, upstream, provider, scope):
    local = await register(client)
    start = query(await client.get(f"{BASE}/{provider}/authorize", params={"next": "//evil.example"}))
    assert start["scope"] == scope
    assert start["client_id"] == "client-id"
    assert start["redirect_uri"] == f"https://gateway.example.com{BASE}/{provider}/callback"
    claims = jwt.decode(start["state"], settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    assert claims["mode"] == "login"
    assert claims["next"] == "/"
    response = await client.get(f"{BASE}/{provider}/callback", params={"code": "valid", "state": start["state"]})
    auth, params = await exchange(client, response)
    assert auth["user"]["id"] == local["user"]["id"]
    assert auth["user"]["has_password"] is True
    assert params["mode"] == "login" and params["provider"] == provider and params["next"] == "/"
    accounts = (await client.get(f"{BASE}/accounts", headers=bearer(auth["access_token"]))).json()
    assert accounts["has_password"] is True
    assert len(accounts["accounts"]) == 1
    account = accounts["accounts"][0]
    assert account["provider_user_id"] == "123"
    assert account["provider_email"] == "owner@example.com"
    assert "created_at" in account and "updated_at" in account
    # Provider ID wins even when the upstream email changes.
    upstream["profile"]["email"] = "changed@example.com"
    upstream["emails"][0]["email"] = "changed@example.com"
    again, _ = await exchange(client, await callback(client, provider))
    assert again["user"]["id"] == local["user"]["id"]


@pytest.mark.parametrize("provider", ["github", "gitlab"])
async def test_unverified_email_never_claims_local_user(client, configured, upstream, provider):
    local = await register(client)
    upstream["emails"][0]["verified"] = False
    upstream["profile"]["confirmed_at"] = None
    auth, _ = await exchange(client, await callback(client, provider))
    assert auth["user"]["id"] != local["user"]["id"]
    assert auth["user"]["email"] != local["user"]["email"]
    assert auth["user"]["has_password"] is False
    me = await client.get("/api/v1/auth/me", headers=bearer(auth["access_token"]))
    assert me.json()["has_password"] is False
    denied = await client.post("/api/v1/auth/login", json={"email": auth["user"]["email"], "password": "!oauth_only"})
    assert denied.status_code == 401
    assert (await client.delete(f"{BASE}/accounts/{provider}", headers=bearer(auth["access_token"]))).status_code == 400


async def test_ticket_once_concurrent_replay_and_token_type_isolation(client, configured, upstream):
    params = query(await callback(client))
    ticket = params["ticket"]
    claims = jwt.decode(ticket, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    assert claims["exp"] - claims["iat"] == 60
    assert claims["jti"]
    assert (await client.get("/api/v1/auth/me", headers=bearer(ticket))).status_code == 401
    results = await asyncio.gather(*[client.post(f"{BASE}/exchange", json={"ticket": ticket}) for _ in range(2)])
    assert sorted(r.status_code for r in results) == [200, 401]
    assert all(r.headers["cache-control"] == "no-store" for r in results)
    auth = next(r.json() for r in results if r.status_code == 200)
    for invalid in (ticket, ticket + "tampered", auth["access_token"]):
        denied = await client.post(f"{BASE}/exchange", json={"ticket": invalid})
        assert denied.status_code == 401
        assert denied.headers["cache-control"] == "no-store"
    expired = jwt.encode({**claims, "iat": 1, "exp": 61}, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    assert (await client.post(f"{BASE}/exchange", json={"ticket": expired})).status_code == 401


async def test_link_conflicts_reauthorization_and_last_method(client, configured, upstream):
    oauth, _ = await exchange(client, await callback(client))
    headers = bearer(oauth["access_token"])
    linked, params = await exchange(client, await callback(client, "gitlab", headers))
    assert linked["user"]["id"] == oauth["user"]["id"] and params["mode"] == "link"
    upstream["profile"]["username"] = "renamed"
    await exchange(client, await callback(client, "gitlab", headers))
    accounts = (await client.get(f"{BASE}/accounts", headers=headers)).json()
    assert len(accounts["accounts"]) == 2
    assert next(a for a in accounts["accounts"] if a["provider"] == "gitlab")["provider_username"] == "renamed"
    other = await register(client, "other@example.com")
    conflict = query(await callback(client, "github", bearer(other["access_token"])))
    assert conflict["error"] == "already_linked"
    assert (await client.delete(f"{BASE}/accounts/github", headers=headers)).status_code == 204
    assert (await client.delete(f"{BASE}/accounts/gitlab", headers=headers)).status_code == 400
    assert (await client.delete(f"{BASE}/accounts/github", headers=headers)).status_code == 404


async def test_password_user_can_unlink_last_provider(client, configured, upstream):
    auth = await register(client)
    headers = bearer(auth["access_token"])
    await exchange(client, await callback(client, headers=headers))
    assert (await client.delete(f"{BASE}/accounts/github", headers=headers)).status_code == 204


@pytest.mark.parametrize("raw", ["acg_project-token", "acgu_user-token"])
async def test_agent_tokens_cannot_manage_human_accounts(client, configured, raw):
    assert (await client.get(f"{BASE}/accounts", headers=bearer(raw))).status_code == 403
    assert (await client.post(f"{BASE}/github/link-url", headers=bearer(raw))).status_code == 403
    assert (await client.delete(f"{BASE}/accounts/github", headers=bearer(raw))).status_code == 403


async def test_callback_errors_and_provider_state_binding(client, configured, upstream):
    assert query(await client.get(f"{BASE}/github/callback"))["error"] == "invalid_state"
    state = query(await client.get(f"{BASE}/github/authorize"))["state"]
    assert query(await client.get(f"{BASE}/gitlab/callback", params={"code": "x", "state": state}))["error"] == "invalid_state"
    for error, expected in [("access_denied", "oauth_denied"), (None, "provider_error")]:
        state = query(await client.get(f"{BASE}/github/authorize"))["state"]
        params = {"state": state}
        if error:
            params["error"] = error
        assert query(await client.get(f"{BASE}/github/callback", params=params))["error"] == expected
    upstream["status"] = 500
    assert query(await callback(client))["error"] == "provider_error"
    async with database.async_session_factory() as db:
        assert (await db.scalars(select(User))).all() == []


@pytest.mark.parametrize("versioned", [True, False])
async def test_v09_migration_preserves_users_and_enforces_uniqueness(tmp_path, monkeypatch, versioned):
    from alembic.config import Config
    from sqlalchemy import inspect, text
    from sqlalchemy.exc import IntegrityError

    from alembic import command

    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    engine = database.make_engine(f"sqlite+aiosqlite:///{tmp_path / 'old.db'}")
    try:
        async with engine.begin() as conn:
            def config(sync):
                return Config(str(database.ALEMBIC_INI), attributes={"connection": sync})
            await conn.run_sync(lambda sync: command.upgrade(config(sync), "0006_semantic_auditor"))
            await conn.execute(text("INSERT INTO users VALUES ('old', 'old@example.com', 'Old', 'hash', CURRENT_TIMESTAMP)"))
            if not versioned:
                await conn.execute(text("DROP TABLE alembic_version"))
        await database.init_db(engine)
        await database.init_db(engine)
        async with engine.begin() as conn:
            assert await conn.scalar(text("SELECT version_num FROM alembic_version")) == "0007_oauth_accounts"
            assert await conn.scalar(text("SELECT email FROM users WHERE id = 'old'")) == "old@example.com"
            uniques = await conn.run_sync(lambda sync: inspect(sync).get_unique_constraints("user_oauth_accounts"))
            assert {tuple(u["column_names"]) for u in uniques} == {
                ("provider", "provider_user_id"), ("user_id", "provider"),
            }
            await conn.execute(text("""INSERT INTO user_oauth_accounts
                (id, user_id, provider, provider_user_id, created_at, updated_at)
                VALUES ('one', 'old', 'github', '123', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"""))
            with pytest.raises(IntegrityError):
                async with conn.begin_nested():
                    await conn.execute(text("""INSERT INTO user_oauth_accounts
                        (id, user_id, provider, provider_user_id, created_at, updated_at)
                        VALUES ('two', 'old', 'github', '456', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"""))
            await conn.execute(text("DELETE FROM users WHERE id = 'old'"))
            assert await conn.scalar(text("SELECT count(*) FROM user_oauth_accounts")) == 0
            await conn.run_sync(lambda sync: command.downgrade(config(sync), "0006_semantic_auditor"))
            assert "user_oauth_accounts" not in await conn.run_sync(lambda sync: inspect(sync).get_table_names())
        await database.init_db(engine)
    finally:
        await engine.dispose()


def test_postgresql_v09_upgrade_sql(monkeypatch):
    from io import StringIO

    from alembic.config import Config

    from alembic import command

    monkeypatch.setattr(settings, "database_url", "postgresql://postgres@localhost/migration_test")
    output = StringIO()
    command.upgrade(Config(str(database.ALEMBIC_INI), output_buffer=output), "0006_semantic_auditor:head", sql=True)
    sql = output.getvalue()
    assert "CREATE TABLE user_oauth_accounts" in sql
    assert "TIMESTAMP WITH TIME ZONE" in sql
    assert "FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE" in sql
    assert "UNIQUE (provider, provider_user_id)" in sql
    assert "UNIQUE (user_id, provider)" in sql


@pytest.mark.parametrize("unsafe", ["https://evil.example", "//evil.example", "/\\evil.example", "/%2Fevil.example",
                                    "/%255Cevil.example", "/\nevil", "javascript:alert(1)"])
async def test_next_rejects_external_and_obfuscated_destinations(client, configured, unsafe):
    state = query(await client.get(f"{BASE}/github/authorize", params={"next": unsafe}))["state"]
    claims = jwt.decode(state, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    assert claims["next"] == "/"


async def test_state_expiry_tamper_replay_and_missing_claims(client, configured, upstream):
    state = query(await client.get(f"{BASE}/github/authorize"))["state"]
    claims = jwt.decode(state, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    invalid_states = [state + "bad", jwt.encode({**claims, "iat": 1, "exp": 2}, settings.jwt_secret,
                                                algorithm=settings.jwt_algorithm)]
    invalid_states.append(jwt.encode({"type": "oauth_state"}, settings.jwt_secret, algorithm=settings.jwt_algorithm))
    for invalid in invalid_states:
        response = await client.get(f"{BASE}/github/callback", params={"state": invalid, "code": "code"})
        assert query(response)["error"] == "invalid_state"
    response = await client.get(f"{BASE}/github/callback", params={"state": state, "code": "code"})
    assert "ticket" in query(response)
    replay = await client.get(f"{BASE}/github/callback", params={"state": state, "code": "code"})
    assert query(replay)["error"] == "invalid_state"


async def test_exchange_validation_errors_are_not_cached(client):
    for payload in ({}, {"ticket": ""}, {"ticket": 42}):
        response = await client.post(f"{BASE}/exchange", json=payload)
        assert response.status_code == 422
        assert response.headers.get("cache-control") == "no-store"


@pytest.mark.parametrize("failure", ["no_id", "empty_token", "wrong_profile", "wrong_emails"])
async def test_malformed_provider_responses_are_safe_errors(client, configured, upstream, failure):
    if failure == "no_id":
        upstream["profile"].pop("id")
    elif failure == "empty_token":
        upstream["token"] = ""
    elif failure == "wrong_profile":
        upstream["profile"] = []
    else:
        upstream["emails"] = {}
    assert query(await callback(client))["error"] == "provider_error"


async def test_non_primary_verified_email_cannot_auto_link(client, configured, upstream):
    local = await register(client)
    upstream["emails"][0]["primary"] = False
    auth, _ = await exchange(client, await callback(client))
    assert auth["user"]["id"] != local["user"]["id"]


async def test_concurrent_unlinks_keep_one_login_method(client, configured, upstream):
    auth, _ = await exchange(client, await callback(client))
    headers = bearer(auth["access_token"])
    await exchange(client, await callback(client, "gitlab", headers))
    results = await asyncio.gather(*[client.delete(f"{BASE}/accounts/{provider}", headers=headers)
                                     for provider in ("github", "gitlab")])
    assert sorted(r.status_code for r in results) == [204, 400]
    assert len((await client.get(f"{BASE}/accounts", headers=headers)).json()["accounts"]) == 1


async def test_same_provider_different_identity_does_not_overwrite(client, configured, upstream):
    auth, _ = await exchange(client, await callback(client))
    upstream["profile"]["id"] = 456
    response = await callback(client, headers=bearer(auth["access_token"]))
    assert query(response)["error"] == "already_linked"
    response = await callback(client)
    assert query(response)["error"] == "already_linked"
    accounts = (await client.get(f"{BASE}/accounts", headers=bearer(auth["access_token"]))).json()["accounts"]
    assert len(accounts) == 1 and accounts[0]["provider_user_id"] == "123"


async def test_state_cannot_be_used_in_another_browser(client, configured, upstream):
    state = query(await client.get(f"{BASE}/github/authorize"))["state"]
    client.cookies.clear()
    response = await client.get(f"{BASE}/github/callback", params={"state": state, "code": "code"})
    assert query(response)["error"] == "invalid_state"


async def test_ticket_cannot_be_used_in_another_browser(client, configured, upstream):
    ticket = query(await callback(client))["ticket"]
    client.cookies.clear()
    response = await client.post(f"{BASE}/exchange", json={"ticket": ticket})
    assert response.status_code == 401


async def test_link_state_cannot_bind_a_different_browser(client, configured, upstream):
    local = await register(client)
    response = await client.post(f"{BASE}/github/link-url", headers=bearer(local["access_token"]))
    state = parse_qs(urlparse(response.json()["authorize_url"]).query)["state"][0]
    client.cookies.clear()
    result = await client.get(f"{BASE}/github/callback", params={"state": state, "code": "code"})
    assert query(result)["error"] == "invalid_state"
    accounts = await client.get(f"{BASE}/accounts", headers=bearer(local["access_token"]))
    assert accounts.json()["accounts"] == []


@pytest.mark.parametrize("public_url,request_url,secure", [
    ("http://localhost:8100", "http://localhost:8100", False),
    ("https://gateway.example.com", "http://gateway.example.com", True),
    ("http://gateway.example.com", "https://gateway.example.com", True),
])
@pytest.mark.parametrize("mode", ["login", "link"])
async def test_browser_cookie_security_attributes(client, configured, monkeypatch, public_url, request_url, secure, mode):
    from http.cookies import SimpleCookie

    monkeypatch.setattr(settings, "public_base_url", public_url)
    client.base_url = request_url
    if mode == "login":
        response = await client.get(f"{BASE}/github/authorize")
    else:
        auth = await register(client)
        response = await client.post(f"{BASE}/github/link-url", headers=bearer(auth["access_token"]))
    cookies = SimpleCookie()
    cookies.load(response.headers.get("set-cookie", ""))
    assert "coop_oauth_browser" in cookies
    cookie = cookies["coop_oauth_browser"]
    assert cookie["httponly"] and cookie["samesite"].lower() == "lax"
    assert bool(cookie["secure"]) is secure
    assert cookie["path"] == BASE and not cookie["domain"]
    assert int(cookie["max-age"]) >= settings.oauth_state_ttl_seconds + 60


async def test_localhost_cookie_flow_and_wrong_browser_does_not_burn_credentials(client, configured, upstream, monkeypatch):
    monkeypatch.setattr(settings, "public_base_url", "http://localhost:8100")
    monkeypatch.setattr(settings, "frontend_base_url", "http://localhost:3100")
    monkeypatch.setattr(settings, "cors_origins", "http://localhost:3100")
    client.base_url = "http://localhost:8100"
    start = await client.get(f"{BASE}/github/authorize")
    state = query(start)["state"]
    original_cookies = httpx.Cookies(client.cookies)
    # A different browser may have its own valid cookie, not just no cookie.
    client.cookies.clear()
    await client.get(f"{BASE}/github/authorize")
    denied = await client.get(f"{BASE}/github/callback", params={"state": state, "code": "code"})
    assert query(denied)["error"] == "invalid_state"
    client.cookies = original_cookies
    response = await client.get(f"{BASE}/github/callback", params={"state": state, "code": "code"})
    ticket = query(response)["ticket"]
    assert response.headers["location"].startswith("http://localhost:3100/auth/callback?")
    client.cookies.clear()
    await client.get(f"{BASE}/github/authorize")
    assert (await client.post(f"{BASE}/exchange", json={"ticket": ticket})).status_code == 401
    client.cookies = original_cookies
    auth = await client.post(f"{BASE}/exchange", json={"ticket": ticket}, headers={"Origin": "http://localhost:3100"})
    assert auth.status_code == 200
    assert auth.headers["access-control-allow-credentials"] == "true"
    assert auth.headers["access-control-allow-origin"] == "http://localhost:3100"
    assert (await client.post(f"{BASE}/exchange", json={"ticket": ticket})).status_code == 401
