import json
import os
import shlex
import stat
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

import pytest

PROJECT = {"id": "project-1", "name": "Verification", "my_roles": ["contributor"]}
OTHER_PROJECT = {"id": "project-2", "name": "Other membership", "my_roles": ["owner"]}
TASK = {
    "id": "task-one-1234",
    "title": "Implement CLI",
    "status": "ready",
    "is_leaf": True,
    "exclusive_scopes": ["src/**", "docs/a?.txt"],
    "acceptance_criteria": [{"id": "one", "description": "Run the tests"}],
}
TASK_URL = f"/api/v1/projects/{PROJECT['id']}/tasks/{TASK['id']}"
TOKEN = "acg_test-token"
CLI_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def gateway():
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def handle_request(self):
            content_length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(content_length)) if content_length else None
            requests.append((self.command, self.path, body))
            path = urlsplit(self.path).path
            if self.headers.get("Authorization") != f"Bearer {TOKEN}":
                status, output = 401, {"detail": "Invalid credential"}
            elif self.command == "GET" and path == "/api/v1/auth/me":
                status, output = 200, {"id": "user"}
            elif self.command == "GET" and path == "/api/v1/projects":
                status, output = 200, [PROJECT, OTHER_PROJECT]
            elif self.command == "GET" and path == f"/api/v1/projects/{PROJECT['id']}":
                status, output = 200, PROJECT
            elif self.command == "GET" and path == f"/api/v1/projects/{OTHER_PROJECT['id']}":
                status, output = 403, {"detail": "Credential is scoped to another project"}
            elif self.command == "GET" and path == f"/api/v1/projects/{PROJECT['id']}/tasks":
                status, output = 200, [
                    TASK,
                    {**TASK, "id": "rejected-leaf", "status": "rejected"},
                    {**TASK, "id": "ready-parent", "is_leaf": False},
                    {**TASK, "id": "draft-leaf", "status": "draft"},
                ]
            elif self.command == "GET" and path == TASK_URL:
                status, output = 200, TASK
            elif self.command == "POST" and path == f"{TASK_URL}/claim":
                status, output = 200, {**TASK, "status": "in_progress"}
            elif self.command == "POST" and path == f"{TASK_URL}/submissions":
                status, output = 201, {"id": "submission-1", "status": "pending_review"}
            else:
                status, output = 404, {"detail": "Unknown route"}
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(output).encode())

        do_GET = do_POST = handle_request

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", requests
        finally:
            server.shutdown()
            thread.join()


def git(repo, *args):
    return subprocess.run(
        ["git", *args], cwd=repo, check=True, capture_output=True, text=True
    ).stdout.strip()


@pytest.fixture
def repo(tmp_path):
    root = tmp_path / "repo"
    root.mkdir()
    git(root, "init", "-b", "main")
    git(root, "config", "user.email", "cli@example.com")
    git(root, "config", "user.name", "CLI Tests")
    (root / "src").mkdir()
    (root / "src" / "base.py").write_text("initial\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "initial")
    return root


@pytest.fixture
def run_coop(repo, tmp_path):
    config_path = tmp_path / "config.json"
    env = {key: value for key, value in os.environ.items() if not key.startswith("COOP_")}
    env.update(PYTHONPATH=str(CLI_ROOT), COOP_CONFIG_PATH=str(config_path))

    def run(*args, cwd=repo, overrides=None):
        return subprocess.run(
            [sys.executable, "-m", "coop_cli", *args],
            cwd=cwd,
            env={**env, **(overrides or {})},
            capture_output=True,
            text=True,
        )

    return run, config_path


@pytest.fixture
def logged_in(run_coop, gateway):
    run, _ = run_coop
    url, _ = gateway
    result = run("login", "--url", url, "--token", TOKEN, "--project", PROJECT["id"])
    assert result.returncode == 0, result.stderr
    return run


def test_login_persists_private_config_and_rejects_bad_credentials(run_coop, gateway):
    run, config = run_coop
    url, _ = gateway
    result = run("login", "--url", f"{url}/api/v1/", "--token", TOKEN, "--project", PROJECT["id"])
    assert result.returncode == 0, result.stderr
    assert stat.S_IMODE(config.stat().st_mode) == 0o600
    saved = json.loads(config.read_text())
    assert saved["token"] == TOKEN
    assert saved["project_id"] == PROJECT["id"]

    result = run("login", "--url", url, "--token", "wrong")
    assert result.returncode != 0
    assert "Invalid credential" in result.stderr
    assert json.loads(config.read_text()) == saved


def test_projects_use_tasks_and_environment_overrides(run_coop, gateway):
    run, config = run_coop
    url, _ = gateway
    overrides = {"COOP_GATEWAY_URL": url, "COOP_TOKEN": TOKEN, "COOP_PROJECT_ID": PROJECT["id"]}
    result = run("projects", overrides=overrides)
    assert result.returncode == 0, result.stderr
    assert all(PROJECT[field] in result.stdout for field in ("id", "name"))
    assert "contributor" in result.stdout
    assert OTHER_PROJECT["id"] not in result.stdout
    result = run("use", "another-project", overrides=overrides)
    assert result.returncode == 0, result.stderr
    assert json.loads(config.read_text())["project_id"] == "another-project"
    result = run("tasks", "--ready", overrides=overrides)
    assert result.returncode == 0, result.stderr
    for value in [TASK["id"], "rejected-leaf", "ready", "src/**"]:
        assert value in result.stdout
    assert "ready-parent" not in result.stdout
    assert "draft-leaf" not in result.stdout
    result = run("tasks", "--project", PROJECT["id"], overrides={**overrides, "COOP_PROJECT_ID": "wrong"})
    assert result.returncode == 0, result.stderr
    assert "ready-parent" in result.stdout
    assert "draft-leaf" in result.stdout


@pytest.mark.parametrize("no_claim", [False, True])
def test_worktree_creates_real_checkout(logged_in, gateway, repo, no_claim):
    if no_claim:
        path = repo.parent / "custom"
        branch = "custom/branch"
        extra = ("--no-claim", "--path", str(path), "--branch", branch, "--base", "main")
    else:
        path = repo.parent / f"acg-wt-{TASK['id'][:8]}"
        branch = f"task/{TASK['id'][:8]}"
        extra = ()
    result = logged_in("worktree", TASK["id"], *extra)
    assert result.returncode == 0, result.stderr
    assert git(path, "branch", "--show-current") == branch
    assert git(path, "rev-parse", "HEAD") == git(repo, "rev-parse", "HEAD")
    assert all(value in result.stdout for value in [str(path), branch, "src/**", "Run the tests"])
    calls = [(method, url) for method, url, _ in gateway[1] if url.startswith(TASK_URL)]
    assert calls == [("GET", TASK_URL)] + ([] if no_claim else [("POST", f"{TASK_URL}/claim")])


def test_check_includes_working_tree_and_both_ends_of_rename(logged_in, repo):
    git(repo, "switch", "-c", "task/verification")
    (repo / "src" / "base.py").write_text("modified\n")
    git(repo, "commit", "-am", "allowed committed change")
    (repo / "docs").mkdir()
    (repo / "docs" / "a1.txt").write_text("staged\n")
    git(repo, "add", "docs/a1.txt")
    odd_path = "src/中文\tfile.py"
    (repo / odd_path).write_text("untracked\n")
    result = logged_in("check", TASK["id"], cwd=repo / "src")
    assert result.returncode == 0, result.stdout + result.stderr

    git(repo, "mv", "src/base.py", "outside.py")
    (repo / "docs" / "a1.txt").rename(repo / "docs" / "a12.txt")
    result = logged_in("check", TASK["id"], "--base", "main")
    assert result.returncode == 2, result.stdout + result.stderr
    assert "outside.py" in result.stdout
    assert "docs/a12.txt" in result.stdout


def test_check_includes_gitlinks_hidden_by_local_diff_config(logged_in, repo):
    git(repo, "config", "diff.ignoreSubmodules", "all")
    commit = git(repo, "rev-parse", "HEAD")
    git(repo, "update-index", "--add", "--cacheinfo", f"160000,{commit},vendor/runtime")

    result = logged_in("check", TASK["id"])
    assert result.returncode == 2, result.stdout + result.stderr
    assert "vendor/runtime" in result.stdout


def test_submit_reports_real_git_and_test_evidence(logged_in, gateway, repo):
    git(repo, "switch", "-c", "task/verification")
    (repo / "src" / "base.py").write_text("committed change\n")
    git(repo, "commit", "-am", "change")
    (repo / "src" / "base.py").write_text("staged change\n")
    git(repo, "add", "src/base.py")
    (repo / "src" / "base.py").write_text("unstaged change\n")
    (repo / "src" / "new.py").write_text("untracked\n")
    markdown = repo / ".git" / "deliverable.md"
    markdown.write_text("## Delivery\n", encoding="utf-8")
    command = python_command(
        "import sys; from pathlib import Path; assert Path('.git').exists(); "
        "print('x' * 5000, flush=True); print('from stderr', file=sys.stderr)"
    )
    result = logged_in(
        "submit", TASK["id"], "--summary", "Verified", "--test-cmd", command, "--markdown-file", str(markdown),
        "--pr-url", "https://example.test/pr/1", cwd=repo / "src",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "submission-1" in result.stdout
    [payload] = [body for method, path, body in gateway[1] if method == "POST" and path == f"{TASK_URL}/submissions"]
    assert payload["verification_source"] == "cli_verified"
    assert payload["changed_scopes"] == ["src/base.py", "src/new.py"]
    assert payload["git_branch"] == "task/verification"
    assert payload["git_commit_sha"] == git(repo, "rev-parse", "HEAD")
    assert payload["deliverable_markdown"] == "## Delivery\n"
    assert payload["pr_url"] == "https://example.test/pr/1"
    metadata = payload["verification_metadata"]
    assert metadata["cli_version"] == "0.10.0"
    assert metadata["base_ref"] == "main"
    assert metadata["git_branch"] == payload["git_branch"]
    assert metadata["git_commit_sha"] == payload["git_commit_sha"]
    assert metadata["diff_files_count"] == 2
    assert "1 file changed" in metadata["diff_stat"]
    assert metadata["test_command"] == command
    assert metadata["test_exit_code"] == 0
    assert metadata["test_passed"] is True
    assert len(metadata["test_output_tail"]) == 4000
    assert metadata["test_output_tail"].endswith("from stderr\n")
    assert metadata["verified_at"].endswith("+00:00")


@pytest.mark.parametrize("allow_failed", [False, True])
def test_failed_test_command_controls_submission(logged_in, gateway, allow_failed):
    command = python_command("print('test failure'); raise SystemExit(7)")
    extras = ("--allow-failed-tests",) if allow_failed else ()
    result = logged_in("submit", TASK["id"], "--summary", "Failed test run", "--test-cmd", command, *extras)
    submissions = [body for method, path, body in gateway[1] if method == "POST" and path == f"{TASK_URL}/submissions"]
    if allow_failed:
        assert result.returncode == 0, result.stderr
        [payload] = submissions
        metadata = payload["verification_metadata"]
        assert metadata["test_exit_code"] == 7
        assert metadata["test_passed"] is False
        assert metadata["test_output_tail"] == "test failure\n"
    else:
        assert result.returncode != 0
        assert "test failure" in result.stderr
        assert not submissions


def python_command(source):
    return shlex.join([sys.executable, "-c", source])


@pytest.mark.parametrize(("exit_code", "ci_status"), [(None, "pending"), (0, "passed"), (7, "failed")])
def test_submit_ci_metadata_tracks_check_result(logged_in, gateway, exit_code, ci_status):
    extra = ()
    if exit_code is not None:
        extra = ("--test-cmd", python_command(f"raise SystemExit({exit_code})"), "--allow-failed-tests")
    result = logged_in(
        "submit", TASK["id"], "--summary", "GitHub Actions", "--source", "ci_verified",
        "--pr-number", "42", "--ci-run-url", "https://github.com/acme/coop/actions/runs/1",
        "--workflow-name", "Coop gate", *extra,
    )
    assert result.returncode == 0, result.stderr
    [payload] = [body for method, path, body in gateway[1] if method == "POST" and path == f"{TASK_URL}/submissions"]
    assert payload["verification_source"] == "ci_verified"
    metadata = payload["verification_metadata"]
    assert metadata["ci_provider"] == "github_actions"
    assert metadata["ci_status"] == ci_status
    assert metadata["test_exit_code"] == exit_code
    assert metadata["pr_number"] == 42
    assert metadata["ci_run_url"] == "https://github.com/acme/coop/actions/runs/1"
    assert metadata["workflow_name"] == "Coop gate"
