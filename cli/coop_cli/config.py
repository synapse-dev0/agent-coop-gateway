import json
import os
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from tempfile import NamedTemporaryFile


@dataclass(frozen=True)
class Config:
    gateway_url: str | None = None
    token: str | None = None
    project_id: str | None = None

    def with_env(self) -> "Config":
        return replace(
            self,
            gateway_url=os.environ.get("COOP_GATEWAY_URL", self.gateway_url),
            token=os.environ.get("COOP_TOKEN", self.token),
            project_id=os.environ.get("COOP_PROJECT_ID", self.project_id),
        )


def config_path() -> Path:
    return Path(os.environ.get("COOP_CONFIG_PATH", "~/.config/agent-coop/config.json")).expanduser()


def load_config() -> Config:
    path = config_path()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return Config()
    except (ValueError, UnicodeError):
        raise ValueError(f"Invalid config JSON in {path}") from None

    fields = ("gateway_url", "token", "project_id")
    if not isinstance(data, dict) or any(
        data.get(field) is not None and not isinstance(data[field], str) for field in fields
    ):
        raise ValueError(f"Invalid connection settings in {path}")
    return Config(**{field: data.get(field) for field in fields})


def save_config(config: Config) -> None:
    path = config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    # Atomically replace the config without exposing a partially written token.
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as output:
        temporary = Path(output.name)
        try:
            json.dump(asdict(config), output, indent=2)
            output.write("\n")
            output.close()
            temporary.chmod(0o600)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
