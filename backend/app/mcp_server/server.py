from collections.abc import Callable
from typing import Any

from fastapi import HTTPException
from mcp.server.mcpserver import Context, MCPServer
from sqlalchemy import desc, select

import app.database as database_mod
from app.api.comments import create_task_comment_service, list_task_comments_service
from app.api.deps import require_permission, resolve_agent_token_actor
from app.domain.dag import load_task_dag
from app.domain.tasks import (
    _load_project_graph,
    check_conflicts,
    claim_task_service,
    create_task_service,
    publish_task_service,
    release_lease_service,
    renew_lease_service,
    review_task_service,
    scan_expired_leases,
    serialize_tasks,
    split_task_service,
    submit_deliverable_service,
    update_dependencies_service,
    waive_submission_scope_service,
)
from app.models import Contract, Project, TaskSubmission
from app.rbac import (
    PERM_CONTRACT_READ,
    PERM_PROJECT_READ,
    PERM_TASK_APPROVE,
    PERM_TASK_CLAIM,
    PERM_TASK_DRAFT,
    PERM_TASK_MANAGE,
    PERM_TASK_PUBLISH,
    PERM_TASK_READ,
    PERM_TASK_RELEASE_LEASE,
    PERM_TASK_REVIEW,
    PERM_TASK_SUBMIT,
    PERM_TASK_WAIVE_SCOPE,
    ActorContext,
)
from app.schemas import (
    AcceptanceCriterion,
    ChecklistResultItem,
    EvidenceItem,
    ReviewCreate,
    SubmissionCreate,
    TaskCommentCreate,
    TaskCommentType,
    TaskCreate,
    TaskSplitRequest,
)

# Tool name -> required permission(s) (any of the listed permissions grants visibility)
TOOL_REQUIRED_PERMISSIONS: dict[str, set[str]] = {
    "get_project_overview": {PERM_PROJECT_READ},
    "list_contracts": {PERM_CONTRACT_READ},
    "get_task_tree": {PERM_TASK_READ},
    "get_task_dag": {PERM_TASK_READ},
    "get_task_detail": {PERM_TASK_READ},
    "list_task_comments": {PERM_TASK_READ},
    "add_task_comment": {PERM_TASK_READ},
    "list_ready_tasks": {PERM_TASK_READ},
    "check_conflicts": {PERM_TASK_READ},
    "create_task": {PERM_TASK_MANAGE, PERM_TASK_DRAFT},
    "split_task": {PERM_TASK_MANAGE},
    "set_task_dependencies": {PERM_TASK_MANAGE},
    "publish_task": {PERM_TASK_PUBLISH},
    "claim_task": {PERM_TASK_CLAIM},
    "renew_lease": {PERM_TASK_CLAIM},
    "release_lease": {PERM_TASK_CLAIM, PERM_TASK_RELEASE_LEASE},
    "submit_deliverable": {PERM_TASK_SUBMIT},
    "list_submissions": {PERM_TASK_READ},
    "waive_submission_scope": {PERM_TASK_WAIVE_SCOPE},
    "review_task": {PERM_TASK_REVIEW, PERM_TASK_APPROVE},
}


def _extract_token_from_headers(headers: Any) -> str | None:
    if not headers:
        return None
    auth = None
    for k, v in headers.items():
        if k.lower() == "authorization":
            auth = v
            break
    if not auth:
        return None
    parts = auth.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


async def _resolve_mcp_actor(headers: Any) -> tuple[Project, ActorContext]:
    raw_token = _extract_token_from_headers(headers)
    if not raw_token or not raw_token.startswith("acg_"):
        raise ValueError("缺少有效的 Agent 工牌凭证（Authorization: Bearer acg_...）")
    async with database_mod.async_session_factory() as db:
        try:
            actor = await resolve_agent_token_actor(db, raw_token)
            project = await db.get(Project, actor.project_id)
            await db.commit()
            if not project:
                raise ValueError("工牌关联的项目不存在")
            return project, actor
        except HTTPException as exc:
            raise ValueError(str(exc.detail)) from exc


async def _role_filter_middleware(ctx: Any, call_next: Callable) -> Any:
    """Dynamically filter tools/list so each Agent only sees tools permitted by its Token."""
    result = await call_next(ctx)
    if getattr(ctx, "method", None) == "tools/list" and isinstance(result, dict) and "tools" in result:
        headers = None
        req = getattr(ctx, "request", None)
        if req is not None:
            headers = getattr(req, "headers", None)
        if headers is None:
            transport = getattr(ctx, "transport", None)
            if transport is not None:
                headers = getattr(transport, "headers", None)

        if not headers:
            return {**result, "tools": []}
        try:
            _, actor = await _resolve_mcp_actor(headers)
            perms = actor.permissions or set()
            filtered = [
                tool
                for tool in result["tools"]
                if not TOOL_REQUIRED_PERMISSIONS.get(tool.get("name", ""))
                or bool(TOOL_REQUIRED_PERMISSIONS[tool.get("name", "")] & perms)
            ]
            return {**result, "tools": filtered}
        except Exception:
            return {**result, "tools": []}
    return result


def _format_http_error(exc: HTTPException) -> dict[str, Any]:
    return {"error": True, "status_code": exc.status_code, "detail": exc.detail}


async def get_project_overview(ctx: Context) -> dict[str, Any]:
    """获取当前项目的总目标、成功标准、全局红线、角色权限和整体进度统计。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        tasks, deps = await _load_project_graph(db, project.id)
        serialized = serialize_tasks(tasks, deps)
        leaves = [t for t in serialized if t.is_leaf]
        done_leaves = [t for t in leaves if t.status == "done"]
        return {
            "project_id": project.id,
            "name": project.name,
            "description": project.description,
            "goal": project.goal,
            "success_criteria": project.success_criteria,
            "constraints": project.constraints,
            "settings": project.settings,
            "actor": {
                "user": actor.display_name,
                "agent_name": actor.agent_name,
                "roles": actor.roles,
                "permissions": sorted(actor.permissions or set()),
            },
            "progress": {
                "total_tasks": len(serialized),
                "leaf_tasks": len(leaves),
                "done_leaf_tasks": len(done_leaves),
                "completion_percent": round((len(done_leaves) / len(leaves)) * 100.0, 1) if leaves else 0.0,
            },
        }


async def list_contracts(ctx: Context) -> list[dict[str, Any]]:
    """列出项目所有公共只读契约（接口图纸/架构规范）。"""
    project, _ = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        items = (
            await db.execute(
                select(Contract).where(Contract.project_id == project.id).order_by(desc(Contract.updated_at))
            )
        ).scalars().all()
        return [
            {
                "id": c.id,
                "slug": c.slug,
                "title": c.title,
                "summary": c.summary,
                "version": c.version,
                "status": c.status,
                "content": c.content,
            }
            for c in items
        ]


async def get_task_tree(ctx: Context, status_filter: str | None = None) -> list[dict[str, Any]]:
    """获取项目任务列表（含父子关系 parent_id、依赖关系 depends_on_task_ids、领地 exclusive_scopes 和验收清单）。"""
    project, _ = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        await scan_expired_leases(db, project)
        tasks, deps = await _load_project_graph(db, project.id)
        items = serialize_tasks(tasks, deps)
        if status_filter:
            items = [t for t in items if t.status == status_filter]
        return [t.model_dump(mode="json") for t in items]


async def get_task_dag(ctx: Context, include_drafts: bool = True) -> dict[str, Any]:
    """获取项目任务的 DAG 拓扑层级、依赖与冲突边及关键路径。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    require_permission(actor, PERM_TASK_READ)
    async with database_mod.async_session_factory() as db:
        dag = await load_task_dag(db, project.id, include_drafts)
        return dag.model_dump(mode="json")


async def get_task_detail(ctx: Context, task_id: str) -> dict[str, Any]:
    """查看单个任务的完整详情、验收标准与最近提交记录。"""
    project, _ = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        tasks, deps = await _load_project_graph(db, project.id)
        target = next((t for t in serialize_tasks(tasks, deps) if t.id == task_id), None)
        if not target:
            return {"error": True, "detail": "任务不存在"}
        subs = (
            await db.execute(
                select(TaskSubmission)
                .where(TaskSubmission.project_id == project.id, TaskSubmission.task_id == task_id)
                .order_by(desc(TaskSubmission.created_at))
                .limit(5)
            )
        ).scalars().all()
        return {
            "task": target.model_dump(mode="json"),
            "recent_submissions": [
                {
                    "id": s.id,
                    "status": s.status,
                    "summary": s.summary,
                    "changed_scopes": s.changed_scopes,
                    "out_of_bounds_scopes": s.out_of_bounds_scopes,
                    "git_branch": s.git_branch,
                    "pr_url": s.pr_url,
                }
                for s in subs
            ],
        }


async def list_task_comments(ctx: Context, task_id: str) -> list[dict[str, Any]]:
    """按时间顺序列出指定任务的留言。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        comments = await list_task_comments_service(db, project.id, actor, task_id)
        return [comment.model_dump(mode="json") for comment in comments]


async def add_task_comment(
    ctx: Context, task_id: str, content: str, comment_type: TaskCommentType = "discussion"
) -> dict[str, Any]:
    """发表任务留言，支持 discussion、blocker、contract_change_request 三种类型。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    payload = TaskCommentCreate(content=content, comment_type=comment_type)
    async with database_mod.async_session_factory() as db:
        comment = await create_task_comment_service(db, project.id, actor, task_id, payload)
        return comment.model_dump(mode="json")


async def list_ready_tasks(ctx: Context) -> list[dict[str, Any]]:
    """列出当前可认领（状态为 ready 或 rejected）的叶子任务。"""
    project, _ = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        await scan_expired_leases(db, project)
        tasks, deps = await _load_project_graph(db, project.id)
        items = [t for t in serialize_tasks(tasks, deps) if t.is_leaf and t.status in ("ready", "rejected")]
        return [t.model_dump(mode="json") for t in items]


async def check_conflicts_tool(ctx: Context, task_id: str | None = None, include_drafts: bool = True) -> dict[str, Any]:
    """运行项目或指定任务的冲突体检（循环依赖、父子领地越界、并行任务领地重叠）。"""
    project, _ = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        res = await check_conflicts(db, project.id, target_task_id=task_id, include_drafts=include_drafts)
        return res.model_dump(mode="json")


async def create_task(
    ctx: Context,
    title: str,
    description: str = "",
    goal_alignment: str = "",
    parent_id: str | None = None,
    priority: str = "medium",
    exclusive_scopes: list[str] | None = None,
    read_scopes: list[str] | None = None,
    acceptance_criteria: list[dict[str, Any]] | None = None,
    depends_on_task_ids: list[str] | None = None,
) -> dict[str, Any]:
    """创建一个新任务（草稿状态）。顶层任务需填写 goal_alignment，子任务 exclusive_scopes 需在父任务范围内。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        criteria = [AcceptanceCriterion.model_validate(c) for c in (acceptance_criteria or [])]
        payload = TaskCreate(
            parent_id=parent_id,
            title=title,
            description=description,
            goal_alignment=goal_alignment,
            priority=priority,  # type: ignore[arg-type]
            exclusive_scopes=exclusive_scopes or [],
            read_scopes=read_scopes or [],
            acceptance_criteria=criteria,
            depends_on_task_ids=depends_on_task_ids or [],
        )
        try:
            out = await create_task_service(db, proj, actor, payload)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def split_task(ctx: Context, parent_task_id: str, subtasks: list[dict[str, Any]]) -> dict[str, Any]:
    """将一个父任务拆解为多个子任务。每个子任务需包含 title、exclusive_scopes、acceptance_criteria 等字段。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            req = TaskSplitRequest(subtasks=[TaskCreate.model_validate(s) for s in subtasks])
            created = await split_task_service(db, proj, actor, parent_task_id, req)
            return {"created": [c.model_dump(mode="json") for c in created]}
        except HTTPException as exc:
            return _format_http_error(exc)


async def set_task_dependencies(ctx: Context, task_id: str, depends_on_task_ids: list[str]) -> dict[str, Any]:
    """设置任务的前置依赖列表（自动检测循环依赖）。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            out = await update_dependencies_service(db, proj, actor, task_id, depends_on_task_ids)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def publish_task(ctx: Context, task_id: str) -> dict[str, Any]:
    """发布草稿任务：执行强冲突体检（领地重叠/循环依赖/目标对齐校验），通过后变为就绪或等待前置。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            out = await publish_task_service(db, proj, actor, task_id)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def claim_task(ctx: Context, task_id: str) -> dict[str, Any]:
    """认领一个就绪叶子任务并获得独占领地租约锁。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            out = await claim_task_service(db, proj, actor, task_id)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def renew_lease(ctx: Context, task_id: str, extend_minutes: int | None = None) -> dict[str, Any]:
    """续期进行中任务的租约锁（心跳保活）。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            out = await renew_lease_service(db, proj, actor, task_id, extend_minutes)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def release_lease(ctx: Context, task_id: str, reason: str = "") -> dict[str, Any]:
    """主动释放或（PM）强制释放任务的租约锁，使其重新变为可认领状态。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            out = await release_lease_service(db, proj, actor, task_id, reason)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def submit_deliverable(
    ctx: Context,
    task_id: str,
    summary: str,
    changed_scopes: list[str] | None = None,
    deliverable_markdown: str = "",
    git_branch: str | None = None,
    git_commit_sha: str | None = None,
    pr_url: str | None = None,
    evidence_items: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """提交任务交付物与实际修改范围清单（changed_scopes）。若发生越界修改将被网关拦截并通知 PM。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        payload = SubmissionCreate(
            summary=summary,
            deliverable_markdown=deliverable_markdown,
            git_branch=git_branch,
            git_commit_sha=git_commit_sha,
            pr_url=pr_url,
            changed_scopes=changed_scopes or [],
            evidence_items=[EvidenceItem.model_validate(e) for e in (evidence_items or [])],
        )
        try:
            sub = await submit_deliverable_service(db, proj, actor, task_id, payload)
            return {
                "submission_id": sub.id,
                "status": sub.status,
                "out_of_bounds_scopes": sub.out_of_bounds_scopes,
                "message": (
                    f"提交因越界路径 {sub.out_of_bounds_scopes} 被拦截，请回退越界文件或联系 PM 特批豁免"
                    if sub.status == "scope_blocked"
                    else "交付物已提交，进入待验收状态"
                ),
            }
        except HTTPException as exc:
            return _format_http_error(exc)


async def list_submissions(
    ctx: Context, task_id: str | None = None, status_filter: str | None = None
) -> list[dict[str, Any]]:
    """列出项目的任务交付物提交记录。"""
    project, _ = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        stmt = select(TaskSubmission).where(TaskSubmission.project_id == project.id)
        if task_id:
            stmt = stmt.where(TaskSubmission.task_id == task_id)
        if status_filter:
            stmt = stmt.where(TaskSubmission.status == status_filter)
        rows = (await db.execute(stmt.order_by(desc(TaskSubmission.created_at)).limit(30))).scalars().all()
        return [
            {
                "id": s.id,
                "task_id": s.task_id,
                "status": s.status,
                "summary": s.summary,
                "deliverable_markdown": s.deliverable_markdown,
                "changed_scopes": s.changed_scopes,
                "out_of_bounds_scopes": s.out_of_bounds_scopes,
                "git_branch": s.git_branch,
                "pr_url": s.pr_url,
                "evidence_items": s.evidence_items,
            }
            for s in rows
        ]


async def waive_submission_scope(ctx: Context, submission_id: str, reason: str) -> dict[str, Any]:
    """（PM 专属）特批豁免一次被越界拦截的交付物提交，允许其进入验收队列并记录审计日志。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            sub = await waive_submission_scope_service(db, proj, actor, submission_id, reason)
            return {"submission_id": sub.id, "status": sub.status, "waiver_reason": sub.waiver_reason}
        except HTTPException as exc:
            return _format_http_error(exc)


async def review_task(
    ctx: Context,
    task_id: str,
    decision: str,
    comment: str = "",
    checklist_results: list[dict[str, Any]] | None = None,
    submission_id: str | None = None,
) -> dict[str, Any]:
    """（Reviewer/PM）对处于待验收状态的任务进行验收评审（decision: 'approve' 或 'reject'）。"""
    project, actor = await _resolve_mcp_actor(ctx.headers)
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        payload = ReviewCreate(
            submission_id=submission_id,
            decision=decision,  # type: ignore[arg-type]
            comment=comment,
            checklist_results=[ChecklistResultItem.model_validate(c) for c in (checklist_results or [])],
        )
        try:
            review, updated_task = await review_task_service(db, proj, actor, task_id, payload)
            return {
                "review_id": review.id,
                "decision": review.decision,
                "task_status": updated_task.status,
                "comment": review.comment,
            }
        except HTTPException as exc:
            return _format_http_error(exc)


def build_mcp_server() -> MCPServer:
    srv = MCPServer(
        name="agent-coop-gateway",
        title="Agent Coop Gateway",
        description="BYOA multi-human, multi-agent project collaboration gateway MCP server.",
        instructions=(
            "你是接入 agent-coop-gateway 的协作 Agent。干活前请先调用 get_project_overview 和 list_contracts "
            "了解项目总目标、全局红线与公共契约；执行任务时严格遵守任务划定的 exclusive_scopes 领地范围，并在提交交付物时如实上报 changed_scopes。"
        ),
        middleware=[_role_filter_middleware],
    )
    srv.add_tool(get_project_overview)
    srv.add_tool(list_contracts)
    srv.add_tool(get_task_tree)
    srv.add_tool(get_task_dag)
    srv.add_tool(get_task_detail)
    srv.add_tool(list_task_comments)
    srv.add_tool(add_task_comment)
    srv.add_tool(list_ready_tasks)
    srv.add_tool(check_conflicts_tool, name="check_conflicts")
    srv.add_tool(create_task)
    srv.add_tool(split_task)
    srv.add_tool(set_task_dependencies)
    srv.add_tool(publish_task)
    srv.add_tool(claim_task)
    srv.add_tool(renew_lease)
    srv.add_tool(release_lease)
    srv.add_tool(submit_deliverable)
    srv.add_tool(list_submissions)
    srv.add_tool(waive_submission_scope)
    srv.add_tool(review_task)
    return srv
