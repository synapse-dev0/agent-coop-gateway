import argparse
import subprocess
import sys
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

from coop_cli import __version__, git_ops
from coop_cli.client import Gateway, GatewayError, project_path, task_path
from coop_cli.config import Config, config_path, load_config, save_config
from coop_cli.scopes import find_out_of_bounds_scopes

TEST_OUTPUT_LENGTH = 4000


def login(args: argparse.Namespace) -> int:
    gateway = Gateway(args.url, args.token)
    try:
        gateway.request("GET", "/auth/me")
    except GatewayError as exc:
        if exc.status not in {404, 405}:
            raise
        gateway.request("GET", "/projects")
    save_config(Config(gateway_url=gateway.url, token=args.token, project_id=args.project))
    print(f"Logged in to {gateway.url}. Config saved to {config_path()}")
    return 0


def use(args: argparse.Namespace, config: Config) -> int:
    save_config(replace(config, project_id=args.project_id))
    print(f"Active project: {args.project_id}")
    return 0


def projects(gateway: Gateway) -> int:
    rows = gateway.projects()
    for project in rows:
        roles = ", ".join(project["my_roles"]) or "-"
        print(f"{project['id']}  {project['name']}  {roles}")
    if not rows:
        print("No accessible projects.")
    return 0


def tasks(args: argparse.Namespace, gateway: Gateway, project_id: str) -> int:
    rows = gateway.request("GET", f"{project_path(project_id)}/tasks")
    if args.ready:
        rows = [task for task in rows if task["is_leaf"] and task["status"] in {"ready", "rejected"}]
    for task in rows:
        scopes = ", ".join(task["exclusive_scopes"]) or "-"
        print(f"{task['id']}  {task['status']}  {task['title']}  {scopes}")
    if not rows:
        print("No matching tasks.")
    return 0


def worktree(args: argparse.Namespace, gateway: Gateway, project_id: str) -> int:
    endpoint = task_path(project_id, args.task_id)
    task = gateway.request("GET", endpoint)
    repo = git_ops.repo_root()
    base = git_ops.resolve_commit(repo, args.base)
    task_prefix = task["id"][:8]
    path = args.path.expanduser().resolve() if args.path else repo.parent / f"acg-wt-{task_prefix}"
    branch = args.branch or f"task/{task_prefix}"
    git_ops.validate_worktree(repo, path, branch)

    if not args.no_claim:
        task = gateway.request("POST", f"{endpoint}/claim")
    try:
        git_ops.add_worktree(repo, path, branch, base)
    except (git_ops.GitError, OSError) as exc:
        if args.no_claim:
            raise
        raise git_ops.GitError(f"{exc}\nTask is claimed. Retry with --no-claim after resolving the Git error.") from exc

    print(f"Worktree: {path}\nBranch: {branch}")
    print("Exclusive scopes:")
    for scope in task["exclusive_scopes"]:
        print(f"  {scope}")
    print("Acceptance criteria:")
    for criterion in task["acceptance_criteria"]:
        print(f"  {criterion['id']}  {criterion['description']}")
    return 0


def report_out_of_bounds(paths: list[str]) -> int:
    print("Out-of-bounds paths:")
    for path in paths:
        print(f"  {path}")
    return 2


def check(args: argparse.Namespace, gateway: Gateway, project_id: str) -> int:
    task = gateway.request("GET", task_path(project_id, args.task_id))
    repo = git_ops.repo_root()
    base = git_ops.resolve_commit(repo, args.base)
    changed = git_ops.changed_files(repo, base)
    out_of_bounds = find_out_of_bounds_scopes(changed, task["exclusive_scopes"])
    if out_of_bounds:
        return report_out_of_bounds(out_of_bounds)
    print(f"Scope check passed for {len(changed)} changed files.")
    return 0


def run_tests(command: str, repo: Path) -> tuple[int, str]:
    with subprocess.Popen(
        command,
        shell=True,
        cwd=repo,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    ) as process:
        tail = ""
        while chunk := process.stdout.read(8192):
            tail = (tail + chunk)[-TEST_OUTPUT_LENGTH:]
        return process.wait(), tail


def submit(args: argparse.Namespace, gateway: Gateway, project_id: str) -> int:
    markdown = args.markdown_file.read_text(encoding="utf-8") if args.markdown_file else args.markdown
    repo = git_ops.repo_root()
    base = git_ops.resolve_commit(repo, args.base)
    exit_code, output = None, None
    if args.test_cmd is not None:
        exit_code, output = run_tests(args.test_cmd, repo)
        if exit_code != 0 and not args.allow_failed_tests:
            raise ValueError(f"Tests failed with exit code {exit_code}. Submission cancelled.\n{output.rstrip()}")

    # Collect the workspace after testing so test-generated changes are included.
    head = git_ops.resolve_commit(repo, "HEAD")
    branch = git_ops.current_branch(repo)
    changed = git_ops.changed_files(repo, base, head)
    metadata = {
        "cli_version": __version__,
        "base_ref": args.base,
        "git_branch": branch,
        "git_commit_sha": head,
        "diff_files_count": len(changed),
        "diff_stat": git_ops.diff_stat(repo, base, head),
        "test_command": args.test_cmd,
        "test_exit_code": exit_code,
        "test_passed": exit_code == 0 if exit_code is not None else None,
        "test_output_tail": output,
        "verified_at": datetime.now(UTC).isoformat(),
    }
    if args.source == "ci_verified":
        ci_status = "pending" if exit_code is None else "passed" if exit_code == 0 else "failed"
        metadata.update(ci_provider="github_actions", ci_status=ci_status)
        metadata.update({
            key: value for key, value in {
                "pr_number": args.pr_number,
                "ci_run_url": args.ci_run_url,
                "workflow_name": args.workflow_name,
            }.items() if value is not None
        })
    result = gateway.request(
        "POST",
        f"{task_path(project_id, args.task_id)}/submissions",
        {
            "summary": args.summary,
            "deliverable_markdown": markdown,
            "pr_url": args.pr_url,
            "git_branch": branch,
            "git_commit_sha": head,
            "changed_scopes": changed,
            "verification_source": args.source,
            "verification_metadata": metadata,
        },
    )
    print(f"Submission {result['id']}: {result['status']}")
    if result["status"] == "scope_blocked":
        return report_out_of_bounds(result["out_of_bounds_scopes"])
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="coop", description="Collaborate with Agent Coop Gateway.")
    parser.add_argument("--version", action="version", version=__version__)
    commands = parser.add_subparsers(dest="command", required=True)

    login_command = commands.add_parser("login", help="Verify and save gateway credentials")
    login_command.add_argument("--url", required=True)
    login_command.add_argument("--token", required=True)
    login_command.add_argument("--project")

    commands.add_parser("projects", help="List accessible projects")
    use_command = commands.add_parser("use", help="Save the active project")
    use_command.add_argument("project_id")

    tasks_command = commands.add_parser("tasks", help="List project tasks")
    tasks_command.add_argument("--ready", action="store_true", help="Only show claimable leaf tasks")

    worktree_command = commands.add_parser("worktree", help="Claim a task and create a Git worktree")
    worktree_command.add_argument("--path", type=Path)
    worktree_command.add_argument("--branch")
    worktree_command.add_argument("--base", default="HEAD", help="Starting Git ref (default: HEAD)")
    worktree_command.add_argument("--no-claim", action="store_true", help="Create the worktree without claiming")

    check_command = commands.add_parser("check", help="Check changed files against task scopes")
    submit_command = commands.add_parser("submit", help="Submit Git and optional test evidence")
    submit_command.add_argument("--summary", required=True)
    submit_command.add_argument("--test-cmd", help="Shell command to run from the repository root")
    submit_command.add_argument("--allow-failed-tests", action="store_true", help="Submit even when tests fail")
    submit_command.add_argument("--pr-url")
    submit_command.add_argument("--source", choices=("cli_verified", "ci_verified"), default="cli_verified")
    submit_command.add_argument("--pr-number", type=int)
    submit_command.add_argument("--ci-run-url")
    submit_command.add_argument("--workflow-name")
    markdown = submit_command.add_mutually_exclusive_group()
    markdown.add_argument("--markdown", default="")
    markdown.add_argument("--markdown-file", type=Path)

    for command in (worktree_command, check_command, submit_command):
        command.add_argument("task_id")
    for command in (tasks_command, worktree_command, check_command, submit_command):
        command.add_argument("--project", help="Override the active project")
    for command in (check_command, submit_command):
        command.add_argument("--base", default="main", help="Git ref to compare with (default: main)")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if args.command == "login":
            return login(args)
        config = load_config()
        if args.command == "use":
            return use(args, config)
        config = config.with_env()
        if not config.gateway_url or not config.token:
            raise ValueError("Run coop login or set COOP_GATEWAY_URL and COOP_TOKEN")
        gateway = Gateway(config.gateway_url, config.token)
        if args.command == "projects":
            return projects(gateway)
        project_id = args.project or config.project_id
        if not project_id:
            raise ValueError("Select a project with coop use or supply --project")
        handlers = {"tasks": tasks, "worktree": worktree, "check": check, "submit": submit}
        return handlers[args.command](args, gateway, project_id)
    except (ValueError, GatewayError, git_ops.GitError, OSError) as exc:
        print(f"coop: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130
