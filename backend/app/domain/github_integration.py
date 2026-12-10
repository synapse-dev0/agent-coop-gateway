import hmac
import json
import re
from secrets import token_urlsafe
from textwrap import dedent
from typing import Any

from fastapi import HTTPException
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.domain.conflicts import find_out_of_bounds_scopes, normalize_scope
from app.domain.events import emit_project_event, record_audit
from app.domain.tasks import _normalize_scopes, submit_deliverable_service
from app.models import Project, ProjectGitIntegration, Task, TaskSubmission, utcnow
from app.rbac import PERM_TASK_MANAGE, PERM_TASK_SUBMIT, ActorContext
from app.schemas import (
    GitIntegrationOut,
    GitIntegrationUpsert,
    GitWebhookResultOut,
    SubmissionCreate,
    VerificationMetadata,
)

PR_ACTIONS = {"opened", "synchronize", "reopened", "edited"}
TASK_REFERENCE = re.compile(r"\[task:([a-zA-Z0-9-]+)\]")
TASK_BRANCH = re.compile(r"task/([a-zA-Z0-9-]+)")
SIGNATURE = re.compile(r"sha256=([a-fA-F0-9]{64})")

GITHUB_ACTIONS_TEMPLATE = dedent("""\
    # Save as .github/workflows/coop-gate.yml.
    # Set the repository Actions secret COOP_WEBHOOK_SECRET to the integration's webhook secret.
    # Use that value as the repository webhook secret and select application/json.
    # Subscribe the webhook to Pull requests, Check suites, and Workflow runs.
    # Use the scope job as a required check on the configured base branch.
    name: Coop PR gate
    on:
      pull_request_target:
        types: [opened, synchronize, reopened, edited]
        branches: [__BASE_BRANCH__]
    concurrency:
      group: coop-pr-scope-${{ github.event.pull_request.number }}
      cancel-in-progress: true
    permissions:
      pull-requests: read
    jobs:
      scope:
        runs-on: ubuntu-latest
        env:
          GH_TOKEN: ${{ github.token }}
          COOP_WEBHOOK_SECRET: ${{ secrets.COOP_WEBHOOK_SECRET }}
          COOP_GATEWAY_URL: __GATEWAY_URL__
          COOP_PROJECT_ID: __PROJECT_ID__
          COOP_REPO: __REPOSITORY__
          COOP_BASE_BRANCH: __LITERAL_BASE_BRANCH__
        steps:
          - name: Check PR file scopes
            run: |
              python3 - <<'PYTHON'
              import hmac
              import json
              import os
              import subprocess
              import urllib.request

              # Read PR metadata only. This workflow has access to the signing secret.
              with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as event_file:
                  payload = json.load(event_file)
              repo = os.environ["COOP_REPO"]
              if payload["repository"]["full_name"].casefold() != repo.casefold():
                  raise SystemExit("Coop gate is configured for a different repository.")
              endpoint = f"repos/{repo}/pulls/{int(payload['number'])}"

              def github(*args):
                  command = ["gh", "api", *args]
                  return json.loads(subprocess.check_output(command))

              expected_sha = payload["pull_request"]["head"]["sha"]
              before = github(endpoint)
              pages = github("--paginate", "--slurp", f"{endpoint}/files?per_page=100")
              after = github(endpoint)
              files = [file for page in pages for file in page]
              if (
                  before["head"]["sha"] != expected_sha
                  or after["head"]["sha"] != expected_sha
                  or before["base"]["ref"] != os.environ["COOP_BASE_BRANCH"]
                  or after["base"]["ref"] != before["base"]["ref"]
                  or after["base"]["sha"] != before["base"]["sha"]
              ):
                  raise SystemExit("The PR base or head changed during scope verification.")
              if len(files) != after["changed_files"]:
                  raise SystemExit("GitHub did not return the complete PR file list.")
              payload["pull_request"] = after
              payload["changed_files"] = [
                  file[key] for file in files for key in ("filename", "previous_filename") if key in file
              ]

              secret = os.environ["COOP_WEBHOOK_SECRET"]
              if not secret:
                  raise SystemExit("Set the COOP_WEBHOOK_SECRET repository secret.")
              body = json.dumps(payload).encode()
              signature = "sha256=" + hmac.digest(secret.encode(), body, "sha256").hex()
              url = os.environ["COOP_GATEWAY_URL"] + "/api/v1/projects/" + os.environ["COOP_PROJECT_ID"]
              request = urllib.request.Request(
                  url + "/git-webhooks/github", data=body, headers={
                      "Content-Type": "application/json",
                      "X-GitHub-Event": "pull_request",
                      "X-Hub-Signature-256": signature,
                  }
              )
              with urllib.request.urlopen(request, timeout=30) as response:
                  result = json.load(response)
              if not result["accepted"] or not result["matched_task_id"] or result["out_of_bounds_scopes"]:
                  raise SystemExit("Coop scope gate rejected this pull request. Review the gateway task.")
              PYTHON
    """)


async def get_integration(db: AsyncSession, project_id: str, *, lock: bool = False) -> ProjectGitIntegration | None:
    query = select(ProjectGitIntegration).where(ProjectGitIntegration.project_id == project_id)
    if lock:
        query = query.with_for_update()
    return await db.scalar(query)


def integration_output(integration: ProjectGitIntegration, raw_secret: str | None = None) -> GitIntegrationOut:
    base_url = settings.public_base_url.rstrip("/")
    base_pattern = re.sub(r"([\\*+?\[\]!])", r"\\\1", integration.default_base_branch)
    workflow_values = {
        "__BASE_BRANCH__": base_pattern,
        "__LITERAL_BASE_BRANCH__": integration.default_base_branch,
        "__GATEWAY_URL__": base_url,
        "__PROJECT_ID__": integration.project_id,
        "__REPOSITORY__": integration.repo_full_name,
    }
    workflow = re.sub(
        r"__[A-Z_]+__", lambda match: json.dumps(workflow_values[match[0]], ensure_ascii=False), GITHUB_ACTIONS_TEMPLATE
    )
    return GitIntegrationOut(
        id=integration.id,
        project_id=integration.project_id,
        provider=integration.provider,
        repo_full_name=integration.repo_full_name,
        default_base_branch=integration.default_base_branch,
        is_active=integration.is_active,
        auto_create_submission=integration.auto_create_submission,
        webhook_url=f"{base_url}/api/v1/projects/{integration.project_id}/git-webhooks/github",
        webhook_secret_preview=f"{integration.webhook_secret[:10]}...",
        raw_webhook_secret=raw_secret,
        github_actions_yaml=workflow,
        last_delivery_at=integration.last_delivery_at,
        last_event_summary=integration.last_event_summary,
        created_at=integration.created_at,
        updated_at=integration.updated_at,
    )


async def upsert_integration(
    db: AsyncSession, project: Project, actor: ActorContext, payload: GitIntegrationUpsert
) -> GitIntegrationOut:
    # Serialize concurrent first-time PUTs, including when there is no integration row to lock.
    if db.get_bind().dialect.name == "sqlite":
        await db.execute(update(Project).where(Project.id == project.id).values(updated_at=Project.updated_at))
    else:
        # FOR NO KEY UPDATE remains compatible with the webhook's foreign-key checks against projects.
        await db.scalar(select(Project.id).where(Project.id == project.id).with_for_update(key_share=True))

    integration = await get_integration(db, project.id, lock=True)
    raw_secret = f"whsec_{token_urlsafe(32)}" if integration is None or payload.rotate_secret else None
    if integration is None:
        integration = ProjectGitIntegration(project_id=project.id, created_by_id=actor.user_id)
        db.add(integration)
    if raw_secret is not None:
        integration.webhook_secret = raw_secret
    integration.repo_full_name = payload.repo_full_name
    integration.default_base_branch = payload.default_base_branch
    integration.is_active = payload.is_active
    integration.auto_create_submission = payload.auto_create_submission
    await db.flush()
    await record_audit(
        db,
        project.id,
        actor,
        "integration.github_updated",
        "git_integration",
        integration.id,
        {"repo_full_name": integration.repo_full_name, "is_active": integration.is_active},
    )
    await db.commit()
    return integration_output(integration, raw_secret)


async def delete_integration(db: AsyncSession, project: Project, actor: ActorContext) -> None:
    integration = await get_integration(db, project.id, lock=True)
    if integration is not None:
        await db.delete(integration)
        await record_audit(
            db,
            project.id,
            actor,
            "integration.github_deleted",
            "git_integration",
            integration.id,
            {"repo_full_name": integration.repo_full_name},
        )
    await db.commit()


def _object(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _string(value: Any, limit: int | None = None) -> str | None:
    if isinstance(value, str) and value and (limit is None or len(value) <= limit):
        return value
    return None


def _task_references(branch: str | None, *texts: Any) -> set[str]:
    references = {prefix for text in texts if isinstance(text, str) for prefix in TASK_REFERENCE.findall(text)}
    if branch and (match := TASK_BRANCH.fullmatch(branch)):
        references.add(match[1])
    return references


async def _match_task(db: AsyncSession, project_id: str, references: set[str]) -> Task | None:
    if not references:
        return None
    tasks = (
        await db.scalars(
            select(Task)
            .where(Task.project_id == project_id, or_(*(Task.id.startswith(prefix) for prefix in references)))
            .limit(2)
        )
    ).all()
    return tasks[0] if len(tasks) == 1 else None


async def _latest_submission(
    db: AsyncSession,
    integration: ProjectGitIntegration,
    *,
    task_id: str | None = None,
    pr_url: str | None = None,
    branch: str | None = None,
    sha: str | None = None,
    allow_missing_branch: bool = False,
    allow_missing_sha: bool = False,
) -> TaskSubmission | None:
    query = select(TaskSubmission).where(TaskSubmission.project_id == integration.project_id)
    if task_id:
        query = query.where(TaskSubmission.task_id == task_id)
    if pr_url:
        query = query.where(TaskSubmission.pr_url == pr_url)
    if branch:
        branch_match = TaskSubmission.git_branch == branch
        query = query.where(
            or_(branch_match, TaskSubmission.git_branch.is_(None)) if allow_missing_branch else branch_match
        )
    if sha:
        sha_match = TaskSubmission.git_commit_sha == sha
        query = query.where(or_(sha_match, TaskSubmission.git_commit_sha.is_(None)) if allow_missing_sha else sha_match)
    submissions = await db.scalars(query.order_by(TaskSubmission.created_at.desc(), TaskSubmission.id.desc()))
    # Existing pre-integration submissions may have no repository recorded.
    latest = None
    for submission in submissions:
        repo = (submission.verification_metadata or {}).get("repo_full_name")
        if isinstance(repo, str) and repo.casefold() != integration.repo_full_name.casefold():
            continue
        if task_id:
            return submission
        if latest is not None and latest.task_id != submission.task_id:
            return None
        if latest is None:
            latest = submission
    return latest


def _changed_files(payload: dict, pr: dict) -> list[str] | None:
    files = payload.get("changed_files", pr.get("changed_files_list"))
    if files is None:
        return None
    if not isinstance(files, list) or any(
        not isinstance(path, str) or not path or "\0" in path or normalize_scope(path) != path for path in files
    ):
        raise HTTPException(400, "Webhook 改动文件列表格式无效")
    return _normalize_scopes(files)


def _include_submission(result: GitWebhookResultOut, submission: TaskSubmission) -> None:
    result.matched_task_id = submission.task_id
    result.submission_id = submission.id
    result.submission_status = submission.status
    result.ci_status = (submission.verification_metadata or {}).get("ci_status")


async def _handle_pull_request(
    db: AsyncSession, integration: ProjectGitIntegration, payload: dict, result: GitWebhookResultOut
) -> None:
    if payload.get("action") not in PR_ACTIONS:
        return
    pr = _object(payload.get("pull_request"))
    head = _object(pr.get("head"))
    branch = _string(head.get("ref"), 200)
    sha = _string(head.get("sha"), 120)
    pr_url = _string(pr.get("html_url"), 500)
    title = _string(pr.get("title"))
    references = _task_references(branch, title, pr.get("body"))
    task = await _match_task(db, integration.project_id, references)
    if task is None:
        previous = pr_url and await _latest_submission(db, integration, pr_url=pr_url)
        if not previous and branch:
            previous = await _latest_submission(db, integration, branch=branch)
        if previous:
            task = await db.get(Task, previous.task_id)
    if task is None:
        result.detail = "未匹配到项目任务"
        return

    result.matched_task_id = task.id
    files = _changed_files(payload, pr)
    raw_number = pr.get("number", payload.get("number"))
    number = raw_number if type(raw_number) is int and raw_number > 0 else None
    metadata = VerificationMetadata(
        pr_number=number,
        pr_title=title,
        pr_state=_string(pr.get("state")),
        repo_full_name=integration.repo_full_name,
    ).model_dump(exclude_none=True)
    if files is not None:
        result.out_of_bounds_scopes = find_out_of_bounds_scopes(files, task.exclusive_scopes or [])
        if integration.auto_create_submission and pr_url and sha:
            existing = await _latest_submission(db, integration, task_id=task.id, pr_url=pr_url, sha=sha)
            if (
                existing
                and existing.verification_source == "ci_verified"
                and set(existing.changed_scopes) == set(files)
            ):
                existing.verification_metadata = {**(existing.verification_metadata or {}), **metadata}
                _include_submission(result, existing)
                result.detail = "已处理该 PR 提交"
                return

        if integration.auto_create_submission and task.status in ("in_progress", "rejected"):
            child_id = await db.scalar(select(Task.id).where(Task.parent_id == task.id).limit(1))
            if child_id is None:
                project = await db.get(Project, integration.project_id)
                # The integration is project-managed automation. Attribute it to its creator, not the claimant.
                actor = ActorContext(
                    user_id=integration.created_by_id,
                    email="",
                    display_name="GitHub",
                    project_id=integration.project_id,
                    permissions={PERM_TASK_SUBMIT, PERM_TASK_MANAGE},
                )
                submission = await submit_deliverable_service(
                    db,
                    project,
                    actor,
                    task.id,
                    SubmissionCreate(
                        summary=title or (f"GitHub PR #{number}" if number else "GitHub pull request"),
                        git_branch=branch,
                        git_commit_sha=sha,
                        pr_url=pr_url,
                        changed_scopes=files,
                        verification_source="ci_verified",
                        verification_metadata=VerificationMetadata(
                            **metadata, ci_provider="github_actions", ci_status="pending"
                        ),
                    ),
                )
                _include_submission(result, submission)
                result.detail = "PR 改动越界" if result.out_of_bounds_scopes else "已创建 PR 交付物"
                return

    latest = await _latest_submission(db, integration, task_id=task.id)
    if latest is not None and (
        (not pr_url or latest.pr_url in (None, pr_url)) and (not branch or latest.git_branch in (None, branch))
    ):
        latest.pr_url = pr_url or latest.pr_url
        latest.git_branch = latest.git_branch or branch
        latest.git_commit_sha = latest.git_commit_sha or sha
        latest.verification_metadata = {**(latest.verification_metadata or {}), **metadata}
        _include_submission(result, latest)
        result.detail = "已关联 PR 信息"
    else:
        result.detail = "已匹配任务，暂无可关联的交付物"


async def _handle_ci_completion(
    db: AsyncSession, integration: ProjectGitIntegration, payload: dict, result: GitWebhookResultOut
) -> dict | None:
    if payload.get("action") != "completed":
        return None
    run = _object(payload.get(result.event))
    conclusion = _string(run.get("conclusion"))
    if conclusion is None:
        return None

    sha = _string(run.get("head_sha"), 120)
    branch = _string(run.get("head_branch"), 200)
    references = _task_references(
        branch, run.get("name"), run.get("display_title"), _object(run.get("head_commit")).get("message")
    )
    task = await _match_task(db, integration.project_id, references)
    task_id = task.id if task else None
    submission = (
        await _latest_submission(db, integration, task_id=task_id, branch=branch, sha=sha, allow_missing_branch=True)
        if sha
        else None
    )
    if submission is None and (branch or task_id):
        submission = await _latest_submission(
            db,
            integration,
            task_id=task_id,
            branch=branch,
            sha=sha,
            allow_missing_branch=task_id is not None,
            allow_missing_sha=True,
        )
    if submission is None:
        result.detail = "未匹配到 CI 对应的交付物"
        return None

    run_url = _string(run.get("html_url")) or _string(run.get("url"))
    name = _string(run.get("name")) or _string(_object(payload.get("workflow")).get("name"))
    if not name:
        name = _string(_object(run.get("app")).get("name"))
    ci_status = "passed" if conclusion == "success" else "failed"
    metadata = VerificationMetadata(
        ci_provider="github_actions",
        ci_status=ci_status,
        test_passed=ci_status == "passed",
        ci_run_url=run_url,
        workflow_name=name,
        repo_full_name=integration.repo_full_name,
        verified_at=utcnow().isoformat(),
    )
    submission.git_commit_sha = submission.git_commit_sha or sha
    submission.verification_metadata = {
        **(submission.verification_metadata or {}),
        **metadata.model_dump(exclude_none=True),
    }
    if submission.verification_source == "self_reported":
        submission.verification_source = "ci_verified"
    _include_submission(result, submission)
    result.detail = "已回写 CI 结果"
    details = {
        "task_id": submission.task_id,
        "submission_id": submission.id,
        "verification_source": submission.verification_source,
        "ci_status": ci_status,
    }
    await record_audit(db, integration.project_id, None, "submission.ci_updated", "submission", submission.id, details)
    return details


async def handle_webhook(
    db: AsyncSession, project_id: str, event: str, signature: str | None, body: bytes
) -> GitWebhookResultOut:
    integration = await get_integration(db, project_id)
    if integration is None:
        raise HTTPException(404, "此项目未配置 GitHub 集成")
    if not integration.is_active:
        raise HTTPException(403, "此项目的 GitHub 集成已禁用")
    match = SIGNATURE.fullmatch(signature or "")
    expected = hmac.digest(integration.webhook_secret.encode(), body, "sha256")
    if match is None or not hmac.compare_digest(expected, bytes.fromhex(match[1])):
        raise HTTPException(401, "GitHub Webhook 签名无效")

    try:
        payload = json.loads(body)
    except (ValueError, RecursionError) as exc:
        raise HTTPException(400, "GitHub Webhook JSON 无效") from exc
    if not isinstance(payload, dict) or not event:
        raise HTTPException(400, "缺少 GitHub Webhook 事件或 JSON 对象")
    repository = _object(payload.get("repository"))
    if "full_name" in repository:
        repo = repository["full_name"]
        if not isinstance(repo, str) or repo.casefold() != integration.repo_full_name.casefold():
            raise HTTPException(403, "GitHub Webhook 仓库与项目配置不一致")

    # Serialize deliveries before querying task submissions, even on SQLite where FOR UPDATE is unavailable.
    # The predicates prevent a delivery from racing with secret rotation, disabling, or repository changes.
    delivery = await db.execute(
        update(ProjectGitIntegration)
        .where(
            ProjectGitIntegration.id == integration.id,
            ProjectGitIntegration.is_active.is_(True),
            ProjectGitIntegration.webhook_secret == integration.webhook_secret,
            ProjectGitIntegration.repo_full_name == integration.repo_full_name,
        )
        .values(last_delivery_at=utcnow(), last_event_summary=event[:300])
    )
    if not delivery.rowcount:
        raise HTTPException(409, "GitHub 集成配置已更改，请重新投递")
    await db.refresh(integration)

    result = GitWebhookResultOut(accepted=True, event=event, detail="已接收，事件无需处理")
    ci_details = None
    if event == "ping":
        result.detail = "GitHub Webhook 连接成功"
    elif event == "pull_request":
        await _handle_pull_request(db, integration, payload, result)
    elif event in ("check_suite", "workflow_run"):
        ci_details = await _handle_ci_completion(db, integration, payload, result)
    await db.commit()

    if ci_details is not None:
        await emit_project_event(db, project_id, "submission.ci_updated", ci_details)
    return result
