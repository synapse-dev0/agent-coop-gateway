import os
import subprocess
from pathlib import Path


class GitError(Exception):
    pass


def git(cwd: Path, *args: str) -> bytes:
    result = subprocess.run(["git", *args], cwd=cwd, capture_output=True)
    if result.returncode != 0:
        raise GitError(os.fsdecode(result.stderr).strip() or f"git {args[0]} exited with {result.returncode}")
    return result.stdout


def repo_root() -> Path:
    return Path(os.fsdecode(git(Path.cwd(), "rev-parse", "--show-toplevel").removesuffix(b"\n")))


def resolve_commit(repo: Path, ref: str) -> str:
    return git(repo, "rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}").decode().strip()


def changed_files(repo: Path, base_commit: str, head: str = "HEAD") -> list[str]:
    # Disabling rename detection records both the removed source and the added destination.
    diff = ("diff", "--name-only", "-z", "--no-renames", "--ignore-submodules=none")
    outputs = (
        git(repo, *diff, f"{base_commit}...{head}", "--"),
        git(repo, *diff, "--cached", head, "--"),
        git(repo, *diff, "--"),
        git(repo, "ls-files", "--others", "--exclude-standard", "-z"),
    )
    return sorted({os.fsdecode(path) for output in outputs for path in output.split(b"\0") if path})


def diff_stat(repo: Path, base_commit: str, head: str) -> str:
    merge_base = git(repo, "merge-base", base_commit, head).decode().strip()
    output = git(repo, "diff", "--shortstat", "--ignore-submodules=none", merge_base, "--")
    return output.decode(errors="replace").strip()


def current_branch(repo: Path) -> str | None:
    return os.fsdecode(git(repo, "branch", "--show-current")).removesuffix("\n") or None


def validate_worktree(repo: Path, path: Path, branch: str) -> None:
    valid_branch = git(repo, "check-ref-format", "--branch", branch).decode().strip()
    if valid_branch != branch:
        raise GitError(f"Invalid worktree branch: {branch}")
    if git(repo, "branch", "--list", "--format=%(refname)", branch):
        raise GitError(f"Branch already exists: {branch}")
    if path.exists() and (not path.is_dir() or any(path.iterdir())):
        raise GitError(f"Worktree path is occupied: {path}")


def add_worktree(repo: Path, path: Path, branch: str, base_commit: str) -> None:
    git(repo, "worktree", "add", "-b", branch, "--", str(path), base_commit)
