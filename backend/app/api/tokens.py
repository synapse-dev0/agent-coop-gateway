from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_project_actor, require_permission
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
from app.schemas import AgentTokenCreate, AgentTokenCreatedOut, AgentTokenOut
from app.security import generate_agent_token

router = APIRouter(prefix="/api/v1", tags=["agent-tokens"])


def _build_mcp_snippet(project_name: str, raw_token: str) -> tuple[str, dict]:
    endpoint = f"{settings.public_base_url.rstrip('/')}/mcp"
    server_key = f"coop-{project_name[:20]}".lower().replace(" ", "-")
    snippet = {
        "mcpServers": {
            server_key: {
                "url": endpoint,
                "headers": {
                    "Authorization": f"Bearer {raw_token}",
                },
            }
        }
    }
    return endpoint, snippet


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

    overrides: list[str] | None = None
    if payload.permission_overrides is not None:
        invalid = set(payload.permission_overrides) - set(ALL_PERMISSIONS)
        if invalid:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"无效权限点：{sorted(invalid)}")
        overrides = sorted(set(payload.permission_overrides))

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

    mcp_endpoint, mcp_snippet = _build_mcp_snippet(project.name, raw_token)
    return AgentTokenCreatedOut(
        id=token_row.id,
        project_id=token_row.project_id,
        user_id=token_row.user_id,
        user_display_name=actor.display_name,
        name=token_row.name,
        agent_type=token_row.agent_type,
        token_prefix=token_row.token_prefix,
        permission_overrides=token_row.permission_overrides,
        effective_permissions=sorted(effective),
        is_revoked=token_row.is_revoked,
        last_used_at=token_row.last_used_at,
        created_at=token_row.created_at,
        raw_token=raw_token,
        mcp_endpoint=mcp_endpoint,
        mcp_config_snippet=mcp_snippet,
        rest_api_base=f"{settings.public_base_url.rstrip('/')}/api/v1/projects/{project.id}",
    )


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
        .where(AgentToken.project_id == project.id)
        .order_by(desc(AgentToken.created_at))
    )
    if scope != "all" or not actor.has_permission(PERM_PROJECT_MANAGE):
        stmt = stmt.where(AgentToken.user_id == actor.user_id)

    rows = (await db.execute(stmt)).all()
    out = []
    for tok, usr, mem in rows:
        eff = compute_effective_permissions(mem.roles, mem.custom_permissions, tok.permission_overrides)
        out.append(
            AgentTokenOut(
                id=tok.id,
                project_id=tok.project_id,
                user_id=tok.user_id,
                user_display_name=usr.display_name,
                name=tok.name,
                agent_type=tok.agent_type,
                token_prefix=tok.token_prefix,
                permission_overrides=tok.permission_overrides,
                effective_permissions=sorted(eff),
                is_revoked=tok.is_revoked,
                last_used_at=tok.last_used_at,
                created_at=tok.created_at,
            )
        )
    return out


@router.delete("/projects/{project_id}/agent-tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_agent_token(
    token_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> None:
    project, actor = ctx
    tok = await db.get(AgentToken, token_id)
    if not tok or tok.project_id != project.id:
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
