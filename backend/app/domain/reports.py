"""Read-only, bilingual project retrospectives from persisted collaboration data."""

from collections import Counter, defaultdict
from typing import Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AgentToken,
    AuditLog,
    ConflictRecord,
    Project,
    ProjectMember,
    Task,
    TaskComment,
    TaskReview,
    TaskSubmission,
    User,
    utcnow,
)
from app.schemas import ProjectReportContributor, ProjectReportOut, ProjectReportStats


def _cell(value: object) -> str:
    # Keep user content from breaking table structure or injecting HTML into previews.
    return (
        str(value)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("|", "&#124;")
        .replace("\r", "")
        .replace("\n", "<br>")
    )


def _format_conflict_message(
    conflict: ConflictRecord,
    lang: Literal["zh", "en"],
    task_titles: dict[str, str],
    task_scopes: dict[str, list[str]],
) -> str:
    if lang == "zh":
        return conflict.message
    primary = task_titles.get(conflict.task_id or "", conflict.task_id or "Unknown task")
    related = task_titles.get(conflict.related_task_id or "", conflict.related_task_id or "Unknown task")
    scopes = ", ".join(conflict.overlapping_scopes or []) or "—"
    if conflict.conflict_type == "cycle_dependency":
        return "Cycle dependency detected: tasks cannot form a circular waiting loop."
    if conflict.conflict_type == "parent_scope_violation":
        return f'Subtask "{primary}" scopes [{scopes}] exceed parent task "{related}" exclusive scopes.'
    if conflict.conflict_type == "scope_overlap":
        return (
            f'Parallel tasks "{primary}" and "{related}" have overlapping exclusive scopes: {scopes}. '
            "Split scopes or add a dependency order."
        )
    if conflict.conflict_type == "out_of_bounds_change":
        allowed = ", ".join(task_scopes.get(conflict.task_id or "", [])) or "none"
        return f'Submission on task "{primary}" touches out-of-bounds paths/tags: {scopes} (allowed: {allowed}).'
    return conflict.message


async def build_project_report(
    db: AsyncSession, project: Project, lang: Literal["zh", "en"] = "zh"
) -> ProjectReportOut:
    async def rows(model):
        return (await db.scalars(select(model).where(model.project_id == project.id).order_by(model.id))).all()

    tasks = await rows(Task)
    submissions = await rows(TaskSubmission)
    reviews = await rows(TaskReview)
    conflicts = await rows(ConflictRecord)
    comments = await rows(TaskComment)
    members = await rows(ProjectMember)
    audits = await rows(AuditLog)
    parent_ids = {t.parent_id for t in tasks if t.parent_id}
    leaves = [t for t in tasks if t.id not in parent_ids]
    task_titles = {t.id: t.title for t in tasks}
    task_scopes = {t.id: list(t.exclusive_scopes or []) for t in tasks}
    statuses = Counter(t.status for t in leaves)
    sources = Counter(s.verification_source for s in submissions)
    stats = ProjectReportStats(
        total_tasks=len(tasks),
        leaf_tasks=len(leaves),
        done_tasks=statuses["done"],
        in_review_tasks=statuses["in_review"],
        in_progress_tasks=statuses["in_progress"],
        blocked_tasks=statuses["blocked"],
        completion_percent=round(statuses["done"] / len(leaves) * 100, 1) if leaves else 0.0,
        total_submissions=len(submissions),
        cli_verified_submissions=sources["cli_verified"],
        ci_verified_submissions=sources["ci_verified"],
        self_reported_submissions=sources["self_reported"],
        total_conflicts=len(conflicts),
        open_conflicts=sum(c.resolution_status == "open" for c in conflicts),
        waived_conflicts=sum(c.resolution_status == "waived" for c in conflicts),
        total_comments=len(comments),
        unresolved_blockers=sum(c.comment_type == "blocker" and not c.resolved for c in comments),
    )
    completed = Counter(t.claimed_by_user_id or t.assignee_user_id for t in leaves if t.status == "done")
    submitted = Counter(s.submitted_by_user_id for s in submissions)
    reviewed = Counter(r.reviewer_user_id for r in reviews)
    contributor_ids = {m.user_id for m in members} | set(completed) | set(submitted) | set(reviewed)
    contributor_ids.update(c.author_user_id for c in comments)
    contributor_ids.discard(None)
    agent_ids = {t.claimed_by_agent_token_id for t in tasks} | {t.created_by_agent_token_id for t in tasks}
    agent_ids.update(s.submitted_by_agent_token_id for s in submissions)
    agent_ids.update(r.reviewer_agent_token_id for r in reviews)
    agent_ids.update(c.author_agent_token_id for c in comments)
    agent_ids.discard(None)
    names = defaultdict(set)
    for token in (await db.scalars(select(AgentToken).where(AgentToken.id.in_(agent_ids)))).all():
        names[token.user_id].add(token.name)
        contributor_ids.add(token.user_id)
    for audit in audits:
        if audit.actor_user_id and audit.actor_agent_name:
            names[audit.actor_user_id].add(audit.actor_agent_name)
            contributor_ids.add(audit.actor_user_id)
    users = (await db.scalars(select(User).where(User.id.in_(contributor_ids)))).all()
    contributors = [
        ProjectReportContributor(
            user_id=user.id,
            display_name=user.display_name,
            agent_names=sorted(names[user.id]),
            tasks_completed=completed[user.id],
            submissions_count=submitted[user.id],
            reviews_count=reviewed[user.id],
        )
        for user in users
    ]
    contributors.sort(
        key=lambda c: (-c.tasks_completed, -c.submissions_count, -c.reviews_count, c.display_name, c.user_id)
    )
    display_names = {u.id: u.display_name for u in users}
    zh = lang == "zh"

    def tr(chinese: str, english: str) -> str:
        return chinese if zh else english

    generated_at = utcnow()
    lines = [
        f"# {tr('项目复盘报告', 'Project Retrospective')}: {_cell(project.name)}",
        "",
        f"{tr('生成时间', 'Generated at')}: {generated_at.isoformat()}",
        "",
        f"## {tr('项目总目标与红线', 'Project goal and constraints')}",
        "",
        _cell(project.goal),
        "",
        f"{tr('成功标准', 'Success criteria')}: {_cell(project.success_criteria)}",
        "",
    ]
    lines.extend(f"- {_cell(constraint)}" for constraint in project.constraints)
    if not project.constraints:
        lines.append(tr("无额外红线。", "No additional constraints."))
    lines += [
        "",
        f"## {tr('完成率与核心统计', 'Completion and key statistics')}",
        "",
        tr("任务状态与完成率按叶子任务计算。", "Task status counts and completion use leaf tasks."),
        "",
        f"| {tr('指标', 'Metric')} | {tr('数量', 'Value')} |",
        "| --- | ---: |",
    ]
    labels = [
        ("total_tasks", "全部任务", "All tasks"),
        ("leaf_tasks", "叶子任务", "Leaf tasks"),
        ("done_tasks", "已完成", "Completed"),
        ("in_review_tasks", "验收中", "In review"),
        ("in_progress_tasks", "进行中", "In progress"),
        ("blocked_tasks", "已阻塞", "Blocked"),
        ("completion_percent", "完成率 (%)", "Completion (%)"),
        ("total_submissions", "提交总数", "Submissions"),
        ("cli_verified_submissions", "CLI 实测验真", "CLI verified"),
        ("ci_verified_submissions", "CI 验真", "CI verified"),
        ("self_reported_submissions", "手动上报", "Self reported"),
        ("total_conflicts", "冲突总数", "Conflicts"),
        ("open_conflicts", "开放冲突", "Open conflicts"),
        ("waived_conflicts", "已豁免冲突", "Waived conflicts"),
        ("total_comments", "评论总数", "Comments"),
        ("unresolved_blockers", "未解决阻塞", "Unresolved blockers"),
    ]
    lines.extend(f"| {tr(cn, en)} | {getattr(stats, key)} |" for key, cn, en in labels)
    lines += [
        "",
        f"## {tr('人 & Agent 贡献明细', 'Human & Agent contributions')}",
        "",
        f"| {tr('成员', 'Contributor')} | Agent | {tr('完成任务', 'Completed tasks')} | {tr('提交', 'Submissions')} | {tr('评审', 'Reviews')} |",
        "| --- | --- | ---: | ---: | ---: |",
    ]
    lines.extend(
        f"| {_cell(c.display_name)} | {_cell(', '.join(c.agent_names)) or '—'} | {c.tasks_completed} | {c.submissions_count} | {c.reviews_count} |"
        for c in contributors
    )
    status_labels = {
        "draft": tr("草稿", "Draft"),
        "ready": tr("就绪", "Ready"),
        "done": tr("已完成", "Done"),
        "in_progress": tr("进行中", "In progress"),
        "in_review": tr("验收中", "In review"),
        "blocked": tr("阻塞", "Blocked"),
    }
    for done, heading in [(True, tr("已完成任务", "Completed tasks")), (False, tr("待推进任务", "Remaining tasks"))]:
        lines += ["", f"## {heading}", ""]
        group = [t for t in leaves if (t.status == "done") == done]
        lines.extend(f"- {_cell(t.title)} (`{t.id}`) — {status_labels.get(t.status, _cell(t.status))}" for t in group)
        if not group:
            lines.append(tr("暂无。", "None."))
    lines += [
        "",
        f"## {tr('验真来源分布', 'Verification sources')}",
        "",
        f"- CLI Verified: {sources['cli_verified']}",
        f"- CI Verified: {sources['ci_verified']}",
        f"- {tr('手动上报', 'Self reported')}: {sources['self_reported']}",
        "",
        f"## {tr('冲突与 PM 豁免记录', 'Conflicts and PM waivers')}",
        "",
    ]
    for conflict in conflicts:
        state = {
            "open": tr("开放", "Open"),
            "waived": tr("已豁免", "Waived"),
            "resolved": tr("已解决", "Resolved"),
        }.get(conflict.resolution_status, conflict.resolution_status)
        resolver = display_names.get(conflict.resolved_by_user_id, conflict.resolved_by_user_id or "—")
        conflict_msg = _format_conflict_message(conflict, lang, task_titles, task_scopes)
        lines.append(
            f"- [{state}] {_cell(conflict_msg)} (`{conflict.id}`) — {tr('处理人', 'Resolved by')}: {_cell(resolver)}; {tr('说明', 'Note')}: {_cell(conflict.resolution_note or '—')}"
        )
    for submission in submissions:
        if submission.waived_by_user_id:
            resolver = display_names.get(submission.waived_by_user_id, submission.waived_by_user_id)
            lines.append(
                f"- {tr('提交豁免', 'Submission waiver')} `{submission.id}` — {_cell(resolver)}: {_cell(submission.waiver_reason or '—')}"
            )
    if not conflicts and not any(s.waived_by_user_id for s in submissions):
        lines.append(tr("暂无。", "None."))
    lines += ["", f"## {tr('未解决阻塞与契约变更请求', 'Unresolved blockers and contract change requests')}", ""]
    unresolved = [c for c in comments if not c.resolved and c.comment_type in {"blocker", "contract_change_request"}]
    for comment in unresolved:
        kind = (
            tr("阻塞", "Blocker")
            if comment.comment_type == "blocker"
            else tr("契约变更请求", "Contract change request")
        )
        lines.append(f"- [{kind}] `{comment.task_id}`: {_cell(comment.content)}")
    if not unresolved:
        lines.append(tr("暂无。", "None."))
    return ProjectReportOut(
        project_id=project.id,
        project_name=project.name,
        lang=lang,
        generated_at=generated_at,
        filename=f"project-{project.id}-report-{lang}-{generated_at:%Y%m%d}.md",
        summary_stats=stats,
        contributors=contributors,
        markdown="\n".join(lines) + "\n",
    )
