from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="COOP_", env_file=".env", extra="ignore")

    app_name: str = "agent-coop-gateway"
    database_url: str = "sqlite+aiosqlite:///./data/coop_gateway.db"
    jwt_secret: str = "dev-secret-change-me-in-production-32bytes!!"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 60 * 24 * 7
    public_base_url: str = "http://localhost:8000"
    frontend_base_url: str = "http://localhost:3000"
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    default_lease_minutes: int = 120
    upload_dir: str = "./data/uploads"
    webhook_timeout_seconds: float = 5.0
    redis_url: str = ""
    rate_limit_enabled: bool = True
    rate_limit_default_rpm: int = 300
    rate_limit_auth_rpm: int = 30
    rate_limit_webhook_rpm: int = 120
    rate_limit_trust_proxy_headers: bool = False
    enable_demo: bool = True
    github_oauth_client_id: str = ""
    github_oauth_client_secret: str = ""
    github_oauth_base_url: str = "https://github.com"
    github_oauth_api_base_url: str = "https://api.github.com"
    gitlab_oauth_client_id: str = ""
    gitlab_oauth_client_secret: str = ""
    gitlab_oauth_base_url: str = "https://gitlab.com"
    oauth_state_ttl_seconds: int = 600

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def ensure_dirs(self) -> None:
        if self.database_url.startswith("sqlite"):
            db_part = self.database_url.split("///", 1)[-1]
            if db_part and db_part != ":memory:":
                Path(db_part).parent.mkdir(parents=True, exist_ok=True)
        Path(self.upload_dir).mkdir(parents=True, exist_ok=True)


settings = Settings()
