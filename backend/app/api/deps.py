from datetime import UTC, datetime

from fastapi import Depends, Header, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import AgentToken, Project, ProjectMember, User
from app.rbac import (
    ALL_PERMISSIONS,
    PERM_PROJECT_MANAGE,
    PERM_PROJECT_READ,
    PERM_TASK_CLAIM,
    PERM_TASK_MANAGE,
    PERM_TASK_READ,
    PERM_TASK_RELEASE_LEASE,
    ActorContext,
    compute_effective_permissions,
    compute_member_permissions,
)
from app.security import decode_access_token, hash_agent_token, is_agent_token

# These REST handlers grant additional rights based on human ownership.
USER_TOKEN_OWNERSHIP_PERMISSIONS = {
    "renew_lease": (PERM_TASK_CLAIM, PERM_TASK_MANAGE),
    "release_lease": (PERM_TASK_CLAIM, PERM_TASK_RELEASE_LEASE),
    "update_task_comment": (PERM_TASK_READ, PERM_TASK_MANAGE),
    "revoke_agent_token": (PERM_PROJECT_MANAGE,),
}


def _extract_bearer(authorization: str | None, query_token: str | None = None) -> str:
    if authorization:
        parts = authorization.strip().split(" ", 1)
        if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
            return parts[1].strip()
    if query_token and query_token.strip():
        return query_token.strip()
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="缺少身份凭证（Bearer Token）")


async def get_project_member(db: AsyncSession, user_id: str, project_id: str) -> ProjectMember | None:
    return await db.scalar(
        select(ProjectMember).where(ProjectMember.project_id == project_id, ProjectMember.user_id == user_id)
    )


async def resolve_agent_token_actor(
    db: AsyncSession,
    raw_token: str,
    expected_project_id: str | None = None,
    *,
    use_default_project: bool = True,
) -> ActorContext:
    agent_token = await db.scalar(select(AgentToken).where(AgentToken.token_hash == hash_agent_token(raw_token)))
    if not agent_token or agent_token.is_revoked:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Agent 工牌无效或已被吊销")

    user_scoped = agent_token.scope_type == "user" and agent_token.project_id is None
    project_id = agent_token.project_id
    if user_scoped:
        project_id = expected_project_id or (agent_token.default_project_id if use_default_project else None)
    elif expected_project_id is not None and project_id != expected_project_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="该 Agent 工牌无权访问此项目")

    user = await db.get(User, agent_token.user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="工牌归属用户不存在")

    roles = []
    if user_scoped and project_id is None:
        perms = set(agent_token.permission_overrides or ALL_PERMISSIONS)
    else:
        member = await get_project_member(db, user.id, project_id) if project_id is not None else None
        if not member:
            detail = "你不是该项目的成员" if user_scoped else "工牌归属用户已不在该项目中"
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)
        roles = list(member.roles)
        perms = compute_effective_permissions(member.roles, member.custom_permissions, agent_token.permission_overrides)

    agent_token.last_used_at = datetime.now(UTC)
    await db.flush()

    return ActorContext(
        user_id=user.id,
        email=user.email,
        display_name=user.display_name,
        project_id=project_id,
        roles=roles,
        permissions=perms,
        agent_token_id=agent_token.id,
        agent_name=agent_token.name,
    )


async def _get_jwt_user(db: AsyncSession, raw: str) -> User:
    payload = decode_access_token(raw)
    if not payload or not payload.get("sub"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录凭证无效或已过期")
    user = await db.get(User, payload["sub"])
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户不存在")
    return user


async def get_human_user(
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> User:
    raw = _extract_bearer(authorization, token)
    if is_agent_token(raw):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="该操作需要人类用户登录")
    return await _get_jwt_user(db, raw)


async def get_current_user(
    request: Request,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> User:
    raw = _extract_bearer(authorization, token)
    if is_agent_token(raw):
        user_scoped = raw.startswith("acgu_")
        if user_scoped and request.method not in {"GET", "HEAD"}:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="该操作需要人类用户登录")
        actor = await resolve_agent_token_actor(db, raw)
        user = await db.get(User, actor.user_id)
        if not user:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户不存在")
        if user_scoped:
            if request.scope["route"].name == "list_my_projects":
                # The existing list handler returns full project metadata for each membership.
                token_row = await db.get(AgentToken, actor.agent_token_id)
                if token_row.permission_overrides == []:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN, detail="Agent 工牌缺少 project:read 权限"
                    )
                require_permission(actor, PERM_PROJECT_READ)
            await db.commit()
        return user

    return await _get_jwt_user(db, raw)


async def get_project_actor(
    project_id: str,
    request: Request,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> tuple[Project, ActorContext]:
    project = await db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="项目不存在")

    raw = _extract_bearer(authorization, token)
    if is_agent_token(raw):
        actor = await resolve_agent_token_actor(db, raw, expected_project_id=project_id)
        if raw.startswith("acgu_"):
            required = USER_TOKEN_OWNERSHIP_PERMISSIONS.get(request.scope["route"].name)
            if required and not any(actor.has_permission(permission) for permission in required):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Agent 工牌缺少执行此操作所需的权限：{' 或 '.join(required)}",
                )
            await db.commit()
        return project, actor

    user = await _get_jwt_user(db, raw)
    member = await get_project_member(db, user.id, project_id)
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
