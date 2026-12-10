from collections.abc import Callable
from typing import Any

from fastapi import HTTPException
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import ValidationError
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

import app.database as database_mod
from app.api.comments import create_task_comment_service, list_task_comments_service
from app.api.deps import get_project_member, require_permission, resolve_agent_token_actor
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
from app.models import AgentToken, Contract, Project, ProjectMember, TaskSubmission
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
    compute_effective_permissions,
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
    VerificationSource,
)
from app.security import is_agent_token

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


def _require_mcp_token(headers: Any) -> str:
    raw_token = _extract_token_from_headers(headers)
    if not raw_token or not is_agent_token(raw_token):
        raise ToolError("缺少有效的 Agent 工牌凭证（Authorization: Bearer acg_... 或 acgu_...）")
    return raw_token


async def _resolve_mcp_actor(
    headers: Any, project_id: str | None = None, *, tool_name: str | None = None
) -> tuple[Project, ActorContext]:
    raw_token = _require_mcp_token(headers)
    async with database_mod.async_session_factory() as db:
        try:
            actor = await resolve_agent_token_actor(db, raw_token, expected_project_id=project_id)
            if actor.project_id is None:
                raise ToolError("请先调用 list_my_projects 和 select_project 选择项目，或显式传入 project_id")
            if raw_token.startswith("acgu_") and tool_name:
                required = TOOL_REQUIRED_PERMISSIONS[tool_name]
                if not required.intersection(actor.permissions or set()):
                    raise ToolError(f"该 Agent 工牌缺少工具 {tool_name} 所需的权限：{' 或 '.join(sorted(required))}")
            project = await db.get(Project, actor.project_id)
            if not project:
                raise ToolError("工牌关联的项目不存在")
            await db.commit()
            return project, actor
        except HTTPException as exc:
            raise ToolError(str(exc.detail)) from exc


async def _discovery_actor(db: AsyncSession, headers: Any) -> tuple[ActorContext, AgentToken]:
    try:
        actor = await resolve_agent_token_actor(db, _require_mcp_token(headers), use_default_project=False)
    except HTTPException as exc:
        raise ToolError(str(exc.detail)) from exc
    token = await db.get(AgentToken, actor.agent_token_id)
    if token is None or token.is_revoked:
        raise ToolError("Agent 工牌无效或已被吊销")
    return actor, token


async def _discoverable_permissions(db: AsyncSession, actor: ActorContext, token: AgentToken) -> set[str]:
    if actor.project_id is not None:
        return actor.permissions or set()
    stmt = select(ProjectMember).where(ProjectMember.user_id == actor.user_id)
    if token.default_project_id is not None:
        stmt = stmt.where(ProjectMember.project_id == token.default_project_id)
    permissions: set[str] = set()
    for member in await db.scalars(stmt):
        permissions |= compute_effective_permissions(
            member.roles, member.custom_permissions, token.permission_overrides
        )
    return permissions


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
            async with database_mod.async_session_factory() as db:
                actor, token = await _discovery_actor(db, headers)
                user_scoped = actor.project_id is None
                perms = await _discoverable_permissions(db, actor, token)
                await db.commit()
            filtered = [
                tool
                for tool in result["tools"]
                if tool["name"] == "list_my_projects"
                or (tool["name"] == "select_project" and user_scoped)
                or bool(TOOL_REQUIRED_PERMISSIONS.get(tool["name"], set()) & perms)
            ]
            return {**result, "tools": filtered}
        except ToolError:
            return {**result, "tools": []}
    return result


def _format_http_error(exc: HTTPException) -> dict[str, Any]:
    return {"error": True, "status_code": exc.status_code, "detail": exc.detail}


async def list_my_projects(ctx: Context) -> list[dict[str, Any]]:
    """列出当前工牌可访问的项目及默认项目。"""
    async with database_mod.async_session_factory() as db:
        actor, token = await _discovery_actor(db, ctx.headers)
        default_id = actor.project_id or token.default_project_id
        stmt = (
            select(Project, ProjectMember)
            .join(ProjectMember, Project.id == ProjectMember.project_id)
            .where(ProjectMember.user_id == actor.user_id)
            .order_by(desc(Project.updated_at), Project.id)
        )
        if actor.project_id is not None:
            stmt = stmt.where(Project.id == actor.project_id)
        rows = (await db.execute(stmt)).all()
        await db.commit()
        return [
            {
                "id": project.id,
                "name": project.name,
                "goal": project.goal,
                "my_roles": member.roles,
                "is_default_project": project.id == default_id,
            }
            for project, member in rows
        ]


async def select_project(ctx: Context, project_id: str) -> dict[str, Any]:
    """为当前用户级工牌设置默认项目。"""
    async with database_mod.async_session_factory() as db:
        actor, token = await _discovery_actor(db, ctx.headers)
        if actor.project_id is not None:
            raise ToolError("单项目工牌不能切换默认项目，请使用用户级工牌（acgu_...）")
        member = await get_project_member(db, actor.user_id, project_id)
        project = await db.get(Project, project_id) if member else None
        if not project:
            raise ToolError("你不是该项目的成员")
        token.default_project_id = project_id
        permissions = compute_effective_permissions(member.roles, member.custom_permissions, token.permission_overrides)
        await db.commit()
        return {
            "project_id": project.id,
            "project_name": project.name,
            "roles": member.roles,
            "effective_permissions": sorted(permissions),
        }


async def get_project_overview(ctx: Context, project_id: str | None = None) -> dict[str, Any]:
    """获取当前项目的总目标、成功标准、全局红线、角色权限和整体进度统计。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="get_project_overview")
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


async def list_contracts(ctx: Context, project_id: str | None = None) -> list[dict[str, Any]]:
    """列出项目所有公共只读契约（接口图纸/架构规范）。"""
    project, _ = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="list_contracts")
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


async def get_task_tree(
    ctx: Context, status_filter: str | None = None, project_id: str | None = None
) -> list[dict[str, Any]]:
    """获取项目任务列表（含父子关系 parent_id、依赖关系 depends_on_task_ids、领地 exclusive_scopes 和验收清单）。"""
    project, _ = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="get_task_tree")
    async with database_mod.async_session_factory() as db:
        await scan_expired_leases(db, project)
        tasks, deps = await _load_project_graph(db, project.id)
        items = serialize_tasks(tasks, deps)
        if status_filter:
            items = [t for t in items if t.status == status_filter]
        return [t.model_dump(mode="json") for t in items]


async def get_task_dag(ctx: Context, include_drafts: bool = True, project_id: str | None = None) -> dict[str, Any]:
    """获取项目任务的 DAG 拓扑层级、依赖与冲突边及关键路径。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="get_task_dag")
    require_permission(actor, PERM_TASK_READ)
    async with database_mod.async_session_factory() as db:
        dag = await load_task_dag(db, project.id, include_drafts)
        return dag.model_dump(mode="json")


async def get_task_detail(ctx: Context, task_id: str, project_id: str | None = None) -> dict[str, Any]:
    """查看单个任务的完整详情、验收标准与最近提交记录。"""
    project, _ = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="get_task_detail")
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
                    "verification_source": s.verification_source,
                    "verification_metadata": s.verification_metadata,
                }
                for s in subs
            ],
        }


async def list_task_comments(ctx: Context, task_id: str, project_id: str | None = None) -> list[dict[str, Any]]:
    """按时间顺序列出指定任务的留言。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="list_task_comments")
    async with database_mod.async_session_factory() as db:
        comments = await list_task_comments_service(db, project.id, actor, task_id)
        return [comment.model_dump(mode="json") for comment in comments]


async def add_task_comment(
    ctx: Context, task_id: str, content: str, comment_type: TaskCommentType = "discussion", project_id: str | None = None
) -> dict[str, Any]:
    """发表任务留言，支持 discussion、blocker、contract_change_request 三种类型。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="add_task_comment")
    payload = TaskCommentCreate(content=content, comment_type=comment_type)
    async with database_mod.async_session_factory() as db:
        comment = await create_task_comment_service(db, project.id, actor, task_id, payload)
        return comment.model_dump(mode="json")


async def list_ready_tasks(ctx: Context, project_id: str | None = None) -> list[dict[str, Any]]:
    """列出当前可认领（状态为 ready 或 rejected）的叶子任务。"""
    project, _ = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="list_ready_tasks")
    async with database_mod.async_session_factory() as db:
        await scan_expired_leases(db, project)
        tasks, deps = await _load_project_graph(db, project.id)
        items = [t for t in serialize_tasks(tasks, deps) if t.is_leaf and t.status in ("ready", "rejected")]
        return [t.model_dump(mode="json") for t in items]


async def check_conflicts_tool(
    ctx: Context, task_id: str | None = None, include_drafts: bool = True, project_id: str | None = None
) -> dict[str, Any]:
    """运行项目或指定任务的冲突体检（循环依赖、父子领地越界、并行任务领地重叠）。"""
    project, _ = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="check_conflicts")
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
    project_id: str | None = None,
) -> dict[str, Any]:
    """创建一个新任务（草稿状态）。顶层任务需填写 goal_alignment，子任务 exclusive_scopes 需在父任务范围内。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="create_task")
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


async def split_task(
    ctx: Context, parent_task_id: str, subtasks: list[dict[str, Any]], project_id: str | None = None
) -> dict[str, Any]:
    """将一个父任务拆解为多个子任务。每个子任务需包含 title、exclusive_scopes、acceptance_criteria 等字段。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="split_task")
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            req = TaskSplitRequest(subtasks=[TaskCreate.model_validate(s) for s in subtasks])
            created = await split_task_service(db, proj, actor, parent_task_id, req)
            return {"created": [c.model_dump(mode="json") for c in created]}
        except HTTPException as exc:
            return _format_http_error(exc)


async def set_task_dependencies(
    ctx: Context, task_id: str, depends_on_task_ids: list[str], project_id: str | None = None
) -> dict[str, Any]:
    """设置任务的前置依赖列表（自动检测循环依赖）。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="set_task_dependencies")
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            out = await update_dependencies_service(db, proj, actor, task_id, depends_on_task_ids)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def publish_task(ctx: Context, task_id: str, project_id: str | None = None) -> dict[str, Any]:
    """发布草稿任务：执行强冲突体检（领地重叠/循环依赖/目标对齐校验），通过后变为就绪或等待前置。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="publish_task")
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            out = await publish_task_service(db, proj, actor, task_id)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def claim_task(ctx: Context, task_id: str, project_id: str | None = None) -> dict[str, Any]:
    """认领一个就绪叶子任务并获得独占领地租约锁。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="claim_task")
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            out = await claim_task_service(db, proj, actor, task_id)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def renew_lease(
    ctx: Context, task_id: str, extend_minutes: int | None = None, project_id: str | None = None
) -> dict[str, Any]:
    """续期进行中任务的租约锁（心跳保活）。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="renew_lease")
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            out = await renew_lease_service(db, proj, actor, task_id, extend_minutes)
            return out.model_dump(mode="json")
        except HTTPException as exc:
            return _format_http_error(exc)


async def release_lease(ctx: Context, task_id: str, reason: str = "", project_id: str | None = None) -> dict[str, Any]:
    """主动释放或（PM）强制释放任务的租约锁，使其重新变为可认领状态。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="release_lease")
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
    project_id: str | None = None,
    verification_source: VerificationSource = "self_reported",
    verification_metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """提交任务交付物与实际修改范围清单（changed_scopes）。若发生越界修改将被网关拦截并通知 PM。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="submit_deliverable")
    async with database_mod.async_session_factory() as db:
        proj = await db.get(Project, project.id)
        try:
            payload = SubmissionCreate(
                summary=summary,
                deliverable_markdown=deliverable_markdown,
                git_branch=git_branch,
                git_commit_sha=git_commit_sha,
                pr_url=pr_url,
                changed_scopes=changed_scopes or [],
                evidence_items=[EvidenceItem.model_validate(e) for e in (evidence_items or [])],
                verification_source=verification_source,
                verification_metadata=verification_metadata,
            )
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
        except ValidationError as exc:
            return {
                "error": True,
                "status_code": 422,
                "detail": exc.errors(include_url=False, include_context=False, include_input=False),
            }
        except HTTPException as exc:
            return _format_http_error(exc)


async def list_submissions(
    ctx: Context, task_id: str | None = None, status_filter: str | None = None, project_id: str | None = None
) -> list[dict[str, Any]]:
    """列出项目的任务交付物提交记录。"""
    project, _ = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="list_submissions")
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
                "verification_source": s.verification_source,
                "verification_metadata": s.verification_metadata,
            }
            for s in rows
        ]


async def waive_submission_scope(
    ctx: Context, submission_id: str, reason: str, project_id: str | None = None
) -> dict[str, Any]:
    """（PM 专属）特批豁免一次被越界拦截的交付物提交，允许其进入验收队列并记录审计日志。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="waive_submission_scope")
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
    project_id: str | None = None,
) -> dict[str, Any]:
    """（Reviewer/PM）对处于待验收状态的任务进行验收评审（decision: 'approve' 或 'reject'）。"""
    project, actor = await _resolve_mcp_actor(ctx.headers, project_id, tool_name="review_task")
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
    srv.add_tool(list_my_projects)
    srv.add_tool(select_project)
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
