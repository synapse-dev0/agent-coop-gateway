from datetime import UTC, datetime

from fastapi import Depends, Header, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import AgentToken, Project, ProjectMember, User
from app.rbac import ActorContext, compute_effective_permissions, compute_member_permissions
from app.security import decode_access_token, hash_agent_token


def _extract_bearer(authorization: str | None, query_token: str | None = None) -> str:
    if authorization:
        parts = authorization.strip().split(" ", 1)
        if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
            return parts[1].strip()
    if query_token and query_token.strip():
        return query_token.strip()
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="缺少身份凭证（Bearer Token）")


async def resolve_agent_token_actor(
    db: AsyncSession, raw_token: str, expected_project_id: str | None = None
) -> ActorContext:
    token_hash = hash_agent_token(raw_token)
    res = await db.execute(select(AgentToken).where(AgentToken.token_hash == token_hash))
    agent_token = res.scalar_one_or_none()
    if not agent_token or agent_token.is_revoked:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Agent 工牌无效或已被吊销")
    if expected_project_id and agent_token.project_id != expected_project_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="该 Agent 工牌无权访问此项目")

    user = await db.get(User, agent_token.user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="工牌归属用户不存在")

    member_res = await db.execute(
        select(ProjectMember).where(
            ProjectMember.project_id == agent_token.project_id,
            ProjectMember.user_id == agent_token.user_id,
        )
    )
    member = member_res.scalar_one_or_none()
    if not member:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="工牌归属用户已不在该项目中")

    agent_token.last_used_at = datetime.now(UTC)
    await db.flush()

    perms = compute_effective_permissions(
        member.roles, member.custom_permissions, agent_token.permission_overrides
    )
    return ActorContext(
        user_id=user.id,
        email=user.email,
        display_name=user.display_name,
        project_id=agent_token.project_id,
        roles=list(member.roles),
        permissions=perms,
        agent_token_id=agent_token.id,
        agent_name=agent_token.name,
    )


async def get_current_user(
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> User:
    raw = _extract_bearer(authorization, token)
    if raw.startswith("acg_"):
        actor = await resolve_agent_token_actor(db, raw)
        user = await db.get(User, actor.user_id)
        if not user:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户不存在")
        return user

    payload = decode_access_token(raw)
    if not payload or not payload.get("sub"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录凭证无效或已过期")
    user = await db.get(User, payload["sub"])
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户不存在")
    return user


async def get_project_actor(
    project_id: str,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> tuple[Project, ActorContext]:
    project = await db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="项目不存在")

    raw = _extract_bearer(authorization, token)
    if raw.startswith("acg_"):
        actor = await resolve_agent_token_actor(db, raw, expected_project_id=project_id)
        return project, actor

    payload = decode_access_token(raw)
    if not payload or not payload.get("sub"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录凭证无效或已过期")
    user = await db.get(User, payload["sub"])
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户不存在")

    member_res = await db.execute(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == user.id,
        )
    )
    member = member_res.scalar_one_or_none()
    if not member:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="你不是该项目的成员")

    perms = compute_member_permissions(member.roles, member.custom_permissions)
    actor = ActorContext(
        user_id=user.id,
        email=user.email,
        display_name=user.display_name,
        project_id=project_id,
        roles=list(member.roles),
        permissions=perms,
        agent_token_id=None,
        agent_name=None,
    )
    return project, actor


def require_permission(actor: ActorContext, permission: str) -> None:
    if not actor.has_permission(permission):
        who = f"Agent 工牌「{actor.agent_name}」" if actor.is_agent else "当前账号"
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"{who}缺少执行此操作所需的权限：{permission}",
        )
