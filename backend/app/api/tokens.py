from json import dumps

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_human_user, get_project_actor, get_project_member, require_permission
from app.config import settings
from app.database import get_db
from app.domain.events import record_audit
from app.models import AgentToken, Project, ProjectMember, User
from app.rbac import (
    ALL_PERMISSIONS,
    PERM_PROJECT_MANAGE,
    PERM_PROJECT_READ,
    ActorContext,
    compute_effective_permissions,
)
from app.schemas import (
    AgentTokenCreate,
    AgentTokenCreatedOut,
    AgentTokenOut,
    UserAgentTokenCreate,
    UserAgentTokenUpdate,
)
from app.security import generate_agent_token

router = APIRouter(prefix="/api/v1", tags=["agent-tokens"])


def _token_out(
    token: AgentToken, display_name: str, member: ProjectMember | None, default_project_name: str | None = None
) -> AgentTokenOut:
    effective = (
        compute_effective_permissions(member.roles, member.custom_permissions, token.permission_overrides)
        if member
        else set()
    )
    return AgentTokenOut.model_validate(token).model_copy(
        update={
            "user_display_name": display_name,
            "default_project_name": default_project_name,
            "effective_permissions": sorted(effective),
        }
    )


def _created_token_out(token: AgentTokenOut, raw_token: str, project_name: str | None = None) -> AgentTokenCreatedOut:
    base_url = settings.public_base_url.rstrip("/")
    endpoint = f"{base_url}/mcp"
    rest_api_base = f"{base_url}/api/v1"
    if project_name is None:
        server_key = "agent-coop-gateway"
        codex_key = "agent_coop_gateway"
    else:
        server_key = f"coop-{project_name[:20]}".lower().replace(" ", "-")
        codex_key = f"coop_{token.project_id}"
        rest_api_base += f"/projects/{token.project_id}"
    authorization = f"Bearer {raw_token}"
    return AgentTokenCreatedOut(
        **token.model_dump(),
        raw_token=raw_token,
        mcp_endpoint=endpoint,
        mcp_config_snippet={"mcpServers": {server_key: {"url": endpoint, "headers": {"Authorization": authorization}}}},
        rest_api_base=rest_api_base,
        codex_toml_snippet=(
            f"[mcp_servers.{codex_key}]\n"
            f"url = {dumps(endpoint, ensure_ascii=False)}\n"
            f"http_headers = {{ Authorization = {dumps(authorization)} }}\n"
        ),
    )


def _validate_overrides(overrides: list[str] | None) -> list[str] | None:
    if overrides is None:
        return None
    invalid = set(overrides) - set(ALL_PERMISSIONS)
    if invalid:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"无效权限点：{sorted(invalid)}")
    return sorted(set(overrides))


async def _get_default_project(
    db: AsyncSession, user_id: str, project_id: str | None
) -> tuple[Project | None, ProjectMember | None]:
    if project_id is None:
        return None, None
    member = await get_project_member(db, user_id, project_id)
    project = await db.get(Project, project_id) if member else None
    if not project:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="你不是该项目的成员")
    return project, member


async def _get_owned_user_token(db: AsyncSession, token_id: str, user_id: str) -> AgentToken:
    token = await db.get(AgentToken, token_id)
    if not token or token.user_id != user_id or token.scope_type != "user":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent 工牌不存在")
    return token


@router.get("/users/me/agent-tokens", response_model=list[AgentTokenOut])
async def list_user_agent_tokens(
    user: User = Depends(get_human_user),
    db: AsyncSession = Depends(get_db),
) -> list[AgentTokenOut]:
    rows = await db.execute(
        select(AgentToken, Project.name, ProjectMember)
        .outerjoin(Project, AgentToken.default_project_id == Project.id)
        .outerjoin(
            ProjectMember,
            (ProjectMember.project_id == AgentToken.default_project_id) & (ProjectMember.user_id == AgentToken.user_id),
        )
        .where(AgentToken.user_id == user.id, AgentToken.scope_type == "user")
        .order_by(desc(AgentToken.created_at))
    )
    return [_token_out(token, user.display_name, member, name) for token, name, member in rows]


@router.post("/users/me/agent-tokens", response_model=AgentTokenCreatedOut, status_code=status.HTTP_201_CREATED)
async def issue_user_agent_token(
    payload: UserAgentTokenCreate,
    user: User = Depends(get_human_user),
    db: AsyncSession = Depends(get_db),
) -> AgentTokenCreatedOut:
    project, member = await _get_default_project(db, user.id, payload.default_project_id)
    overrides = _validate_overrides(payload.permission_overrides)
    raw_token, prefix, token_hash = generate_agent_token("user")
    token = AgentToken(
        scope_type="user",
        default_project_id=payload.default_project_id,
        user_id=user.id,
        name=payload.name.strip(),
        agent_type=payload.agent_type.strip() or "custom",
        token_prefix=prefix,
        token_hash=token_hash,
        permission_overrides=overrides,
    )
    db.add(token)
    await db.commit()
    await db.refresh(token)
    return _created_token_out(
        _token_out(token, user.display_name, member, project.name if project else None), raw_token
    )


@router.patch("/users/me/agent-tokens/{token_id}", response_model=AgentTokenOut)
async def update_user_agent_token(
    token_id: str,
    payload: UserAgentTokenUpdate,
    user: User = Depends(get_human_user),
    db: AsyncSession = Depends(get_db),
) -> AgentTokenOut:
    token = await _get_owned_user_token(db, token_id, user.id)
    if "default_project_id" in payload.model_fields_set:
        project, member = await _get_default_project(db, user.id, payload.default_project_id)
        token.default_project_id = payload.default_project_id
        await db.commit()
    else:
        project = await db.get(Project, token.default_project_id) if token.default_project_id is not None else None
        member = await get_project_member(db, user.id, project.id) if project else None
    return _token_out(token, user.display_name, member, project.name if project else None)


@router.delete("/users/me/agent-tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_user_agent_token(
    token_id: str,
    user: User = Depends(get_human_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    token = await _get_owned_user_token(db, token_id, user.id)
    token.is_revoked = True
    await db.commit()


@router.get("/permissions/catalog")
async def get_permission_catalog() -> dict:
    return {
        "permissions": ALL_PERMISSIONS,
        "labels": {
            "project:read": "查看项目总目标、红线与进度",
            "project:manage": "修改项目总目标、全局红线与门禁开关",
            "member:invite": "生成邀请链接拉人加入",
            "member:manage_roles": "分配与修改成员角色",
            "webhook:manage": "配置外部 Webhook 推送通知",
            "contract:read": "查看公共契约（只读图纸）",
            "contract:write": "创建与更新公共契约版本",
            "task:read": "查看任务树、依赖与领地",
            "task:draft": "创建任务草稿/提建议",
            "task:manage": "编辑/拆解父子任务、排依赖、划领地",
            "task:publish": "正式发布任务（触发冲突体检）",
            "task:waive_scope": "特批豁免越界修改",
            "task:release_lease": "强制释放超时/停滞任务锁",
            "task:claim": "认领就绪任务并上锁",
            "task:submit": "提交任务交付物与改动清单",
            "task:review": "填写预审意见与验收清单核对",
            "task:approve": "正式验收通过或打回任务",
            "audit:read": "查看全链路审计日志",
        },
    }


@router.post(
    "/projects/{project_id}/agent-tokens",
    response_model=AgentTokenCreatedOut,
    status_code=status.HTTP_201_CREATED,
)
async def issue_agent_token(
    payload: AgentTokenCreate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> AgentTokenCreatedOut:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    if actor.is_agent:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="出于安全考虑，Agent 不能代为签发新的 Agent 工牌，请由人类在 Web 端操作",
        )

    member = (
        await db.execute(
            select(ProjectMember).where(
                ProjectMember.project_id == project.id,
                ProjectMember.user_id == actor.user_id,
            )
        )
    ).scalar_one()

    overrides = _validate_overrides(payload.permission_overrides)

    raw_token, prefix, token_hash = generate_agent_token()
    token_row = AgentToken(
        project_id=project.id,
        user_id=actor.user_id,
        name=payload.name.strip(),
        agent_type=payload.agent_type.strip() or "custom",
        token_prefix=prefix,
        token_hash=token_hash,
        permission_overrides=overrides,
    )
    db.add(token_row)
    await db.flush()

    effective = compute_effective_permissions(member.roles, member.custom_permissions, overrides)
    await record_audit(
        db,
        project.id,
        actor,
        action="agent_token.issued",
        resource_type="agent_token",
        resource_id=token_row.id,
        details={
            "name": token_row.name,
            "agent_type": token_row.agent_type,
            "narrowed": overrides is not None,
            "effective_permissions": sorted(effective),
        },
    )
    await db.commit()
    await db.refresh(token_row)

    return _created_token_out(_token_out(token_row, actor.display_name, member), raw_token, project.name)


@router.get("/projects/{project_id}/agent-tokens", response_model=list[AgentTokenOut])
async def list_agent_tokens(
    scope: str = "mine",  # "mine" | "all"
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[AgentTokenOut]:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)

    stmt = (
        select(AgentToken, User, ProjectMember)
        .join(User, AgentToken.user_id == User.id)
        .join(
            ProjectMember,
            (ProjectMember.project_id == AgentToken.project_id) & (ProjectMember.user_id == AgentToken.user_id),
        )
        .where(AgentToken.project_id == project.id, AgentToken.scope_type == "project")
        .order_by(desc(AgentToken.created_at))
    )
    if scope != "all" or not actor.has_permission(PERM_PROJECT_MANAGE):
        stmt = stmt.where(AgentToken.user_id == actor.user_id)

    rows = await db.execute(stmt)
    return [_token_out(token, user.display_name, member) for token, user, member in rows]


@router.delete("/projects/{project_id}/agent-tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_agent_token(
    token_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> None:
    project, actor = ctx
    tok = await db.get(AgentToken, token_id)
    if not tok or tok.project_id != project.id or tok.scope_type != "project":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent 工牌不存在")
    if tok.user_id != actor.user_id and not actor.has_permission(PERM_PROJECT_MANAGE):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权吊销他人的 Agent 工牌")

    tok.is_revoked = True
    await record_audit(
        db,
        project.id,
        actor,
        action="agent_token.revoked",
        resource_type="agent_token",
        resource_id=tok.id,
        details={"name": tok.name},
    )
    await db.commit()
