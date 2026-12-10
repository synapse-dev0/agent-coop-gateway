import json
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class GatewayError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Use the configured origin for bearer credentials.
        return None


class Gateway:
    def __init__(self, url: str, token: str):
        parsed = urlsplit(url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or any(
            [parsed.username is not None, parsed.password is not None, parsed.query, parsed.fragment]
        ):
            raise ValueError("Gateway URL must be an HTTP(S) URL without credentials, query or fragment")
        self.url = parsed.geturl().rstrip("/").removesuffix("/api/v1")
        self.token = token
        self.opener = build_opener(NoRedirects())

    def request(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        headers = {"Authorization": f"Bearer {self.token}", "Accept": "application/json"}
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = Request(f"{self.url}/api/v1{path}", data=data, headers=headers, method=method)
        try:
            with self.opener.open(req, timeout=30) as response:
                return json.load(response)
        except HTTPError as exc:
            with exc:
                try:
                    detail = json.load(exc).get("detail", exc.reason)
                except (ValueError, AttributeError):
                    detail = exc.reason
            if isinstance(detail, list):
                detail = "; ".join(
                    item.get("msg", str(item)) if isinstance(item, dict) else str(item) for item in detail
                )
            raise GatewayError(f"HTTP {exc.code}: {detail}", exc.code) from None
        except URLError as exc:
            raise GatewayError(f"Unable to reach the gateway: {exc.reason}") from None
        except ValueError:
            raise GatewayError("Gateway returned an invalid JSON response") from None

    def projects(self) -> list[dict[str, Any]]:
        projects = self.request("GET", "/projects")
        if not self.token.startswith("acg_"):
            return projects

        # The REST list is membership-based even for legacy single-project tokens.
        accessible = []
        for project in projects:
            try:
                accessible.append(self.request("GET", project_path(project["id"])))
            except GatewayError as exc:
                if exc.status not in {403, 404}:
                    raise
        return accessible


def project_path(project_id: str) -> str:
    return f"/projects/{quote(project_id, safe='')}"


def task_path(project_id: str, task_id: str) -> str:
    return f"{project_path(project_id)}/tasks/{quote(task_id, safe='')}"
