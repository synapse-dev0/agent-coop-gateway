from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_project_actor, require_permission
from app.config import settings
from app.database import get_db
from app.domain.events import emit_project_event, record_audit
from app.models import (
    AgentToken,
    AuditLog,
    ConflictRecord,
    Contract,
    ContractRevision,
    Project,
    ProjectInvitation,
    ProjectMember,
    Task,
    User,
)
from app.rbac import (
    ALL_PERMISSIONS,
    PERM_AUDIT_READ,
    PERM_CONTRACT_READ,
    PERM_CONTRACT_WRITE,
    PERM_MEMBER_INVITE,
    PERM_MEMBER_MANAGE_ROLES,
    PERM_PROJECT_MANAGE,
    PERM_PROJECT_READ,
    VALID_ROLES,
    ActorContext,
    compute_member_permissions,
)
from app.schemas import (
    AuditLogOut,
    ContractCreate,
    ContractOut,
    ContractRevisionOut,
    ContractUpdate,
    InvitationAcceptResponse,
    InvitationCreate,
    InvitationOut,
    MemberOut,
    MemberRolesUpdate,
    ProjectCreate,
    ProjectOut,
    ProjectOverviewOut,
    ProjectProgressStats,
    ProjectUpdate,
)
from app.security import generate_invite_code

router = APIRouter(prefix="/api/v1", tags=["projects"])


def _project_to_out(project: Project, roles: list[str], perms: set[str]) -> ProjectOut:
    return ProjectOut(
        id=project.id,
        name=project.name,
        description=project.description,
        goal=project.goal,
        success_criteria=project.success_criteria,
        constraints=list(project.constraints or []),
        settings=dict(project.settings or {}),
        created_by_id=project.created_by_id,
        created_at=project.created_at,
        updated_at=project.updated_at,
        my_roles=list(roles),
        my_permissions=sorted(perms),
    )


def _validate_roles(roles: list[str]) -> list[str]:
    clean = []
    for r in roles:
        rn = r.strip().lower()
        if rn not in VALID_ROLES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"不支持的角色：{r}，可选：{sorted(VALID_ROLES)}",
            )
        if rn not in clean:
            clean.append(rn)
    if not clean:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="至少需要分配一个角色")
    return clean


@router.get("/projects", response_model=list[ProjectOut])
async def list_my_projects(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ProjectOut]:
    res = await db.execute(
        select(Project, ProjectMember)
        .join(ProjectMember, Project.id == ProjectMember.project_id)
        .where(ProjectMember.user_id == current_user.id)
        .order_by(desc(Project.updated_at))
    )
    rows = res.all()
    return [
        _project_to_out(proj, mem.roles, compute_member_permissions(mem.roles, mem.custom_permissions))
        for proj, mem in rows
    ]


@router.post("/projects", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: ProjectCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ProjectOut:
    project = Project(
        name=payload.name.strip(),
        description=payload.description.strip(),
        goal=payload.goal.strip(),
        success_criteria=payload.success_criteria.strip(),
        constraints=[c.strip() for c in payload.constraints if c.strip()],
        settings=payload.settings.model_dump(),
        created_by_id=current_user.id,
    )
    db.add(project)
    await db.flush()

    # Creator starts as owner + pm + reviewer so single-person setup works effortlessly
    owner_roles = ["owner", "pm", "reviewer"]
    member = ProjectMember(
        project_id=project.id,
        user_id=current_user.id,
        roles=owner_roles,
        custom_permissions=[],
    )
    db.add(member)

    perms = compute_member_permissions(owner_roles)
    actor = ActorContext(
        user_id=current_user.id,
        email=current_user.email,
        display_name=current_user.display_name,
        project_id=project.id,
        roles=owner_roles,
        permissions=perms,
    )
    await record_audit(
        db,
        project.id,
        actor,
        action="project.created",
        resource_type="project",
        resource_id=project.id,
        details={"name": project.name, "goal": project.goal},
    )
    await db.commit()
    await db.refresh(project)
    return _project_to_out(project, owner_roles, perms)


@router.get("/projects/{project_id}", response_model=ProjectOut)
async def get_project(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
) -> ProjectOut:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    return _project_to_out(project, actor.roles or [], actor.permissions or set())


@router.get("/projects/{project_id}/overview", response_model=ProjectOverviewOut)
async def get_project_overview(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> ProjectOverviewOut:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)

    tasks = (await db.execute(select(Task).where(Task.project_id == project.id))).scalars().all()
    parent_ids = {t.parent_id for t in tasks if t.parent_id}
    leaf_tasks = [t for t in tasks if t.id not in parent_ids]
    done_leaves = [t for t in leaf_tasks if t.status == "done"]

    conflicts = (
        await db.execute(
            select(ConflictRecord).where(
                ConflictRecord.project_id == project.id,
                ConflictRecord.resolution_status == "open",
            )
        )
    ).scalars().all()
    members = (
        await db.execute(select(ProjectMember).where(ProjectMember.project_id == project.id))
    ).scalars().all()
    tokens = (
        await db.execute(
            select(AgentToken).where(
                AgentToken.project_id == project.id,
                AgentToken.is_revoked.is_(False),
            )
        )
    ).scalars().all()
    contracts = (
        await db.execute(select(Contract).where(Contract.project_id == project.id))
    ).scalars().all()

    completion_percent = round((len(done_leaves) / len(leaf_tasks)) * 100.0, 1) if leaf_tasks else 0.0
    stats = ProjectProgressStats(
        total_tasks=len(tasks),
        leaf_tasks=len(leaf_tasks),
        done_tasks=sum(1 for t in tasks if t.status == "done"),
        in_progress_tasks=sum(1 for t in tasks if t.status == "in_progress"),
        in_review_tasks=sum(1 for t in tasks if t.status == "in_review"),
        ready_tasks=sum(1 for t in tasks if t.status == "ready"),
        blocked_tasks=sum(1 for t in tasks if t.status == "blocked"),
        draft_tasks=sum(1 for t in tasks if t.status == "draft"),
        rejected_tasks=sum(1 for t in tasks if t.status == "rejected"),
        open_conflicts=len(conflicts),
        completion_percent=completion_percent,
    )
    return ProjectOverviewOut(
        project=_project_to_out(project, actor.roles or [], actor.permissions or set()),
        stats=stats,
        member_count=len(members),
        active_agent_token_count=len(tokens),
        contract_count=len(contracts),
    )


@router.patch("/projects/{project_id}", response_model=ProjectOut)
async def update_project(
    payload: ProjectUpdate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> ProjectOut:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_MANAGE)

    changes: dict = {}
    goal_changed = False
    if payload.name is not None:
        project.name = payload.name.strip()
        changes["name"] = project.name
    if payload.description is not None:
        project.description = payload.description.strip()
        changes["description"] = project.description
    if payload.goal is not None:
        if payload.goal.strip() != project.goal:
            goal_changed = True
        project.goal = payload.goal.strip()
        changes["goal"] = project.goal
    if payload.success_criteria is not None:
        project.success_criteria = payload.success_criteria.strip()
        changes["success_criteria"] = project.success_criteria
    if payload.constraints is not None:
        project.constraints = [c.strip() for c in payload.constraints if c.strip()]
        changes["constraints"] = project.constraints
    if payload.settings is not None:
        project.settings = payload.settings.model_dump()
        changes["settings"] = project.settings

    await record_audit(
        db,
        project.id,
        actor,
        action="project.updated",
        resource_type="project",
        resource_id=project.id,
        details=changes,
    )
    await db.commit()
    await db.refresh(project)

    if goal_changed:
        await emit_project_event(
            db,
            project.id,
            "project.goal_updated",
            {"goal": project.goal, "constraints": project.constraints},
            actor=actor,
        )
    return _project_to_out(project, actor.roles or [], actor.permissions or set())


# --- Members ---
@router.get("/projects/{project_id}/members", response_model=list[MemberOut])
async def list_members(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[MemberOut]:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    res = await db.execute(
        select(ProjectMember, User)
        .join(User, ProjectMember.user_id == User.id)
        .where(ProjectMember.project_id == project.id)
        .order_by(ProjectMember.joined_at)
    )
    out = []
    for mem, usr in res.all():
        eff = compute_member_permissions(mem.roles, mem.custom_permissions)
        out.append(
            MemberOut(
                id=mem.id,
                project_id=mem.project_id,
                user_id=mem.user_id,
                email=usr.email,
                display_name=usr.display_name,
                roles=list(mem.roles),
                custom_permissions=list(mem.custom_permissions or []),
                effective_permissions=sorted(eff),
                joined_at=mem.joined_at,
            )
        )
    return out


@router.patch("/projects/{project_id}/members/{member_user_id}", response_model=MemberOut)
async def update_member_roles(
    member_user_id: str,
    payload: MemberRolesUpdate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> MemberOut:
    project, actor = ctx
    require_permission(actor, PERM_MEMBER_MANAGE_ROLES)

    clean_roles = _validate_roles(payload.roles)
    res = await db.execute(
        select(ProjectMember, User)
        .join(User, ProjectMember.user_id == User.id)
        .where(ProjectMember.project_id == project.id, ProjectMember.user_id == member_user_id)
    )
    row = res.one_or_none()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="该项目成员不存在")
    mem, usr = row

    # Guard: project must always retain at least one owner
    if "owner" in mem.roles and "owner" not in clean_roles:
        all_members = (
            await db.execute(select(ProjectMember).where(ProjectMember.project_id == project.id))
        ).scalars().all()
        other_owners = [m for m in all_members if m.user_id != member_user_id and "owner" in (m.roles or [])]
        if not other_owners:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="项目至少需要保留一位 Owner（创建者/管理员）",
            )

    mem.roles = clean_roles
    if payload.custom_permissions is not None:
        invalid = set(payload.custom_permissions) - set(ALL_PERMISSIONS)
        if invalid:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"无效权限点：{sorted(invalid)}")
        mem.custom_permissions = sorted(set(payload.custom_permissions))

    await record_audit(
        db,
        project.id,
        actor,
        action="member.roles_updated",
        resource_type="member",
        resource_id=member_user_id,
        details={"roles": mem.roles, "custom_permissions": mem.custom_permissions},
    )
    await db.commit()
    await db.refresh(mem)

    eff = compute_member_permissions(mem.roles, mem.custom_permissions)
    return MemberOut(
        id=mem.id,
        project_id=mem.project_id,
        user_id=mem.user_id,
        email=usr.email,
        display_name=usr.display_name,
        roles=list(mem.roles),
        custom_permissions=list(mem.custom_permissions or []),
        effective_permissions=sorted(eff),
        joined_at=mem.joined_at,
    )


# --- Invitations ---
@router.post(
    "/projects/{project_id}/invitations",
    response_model=InvitationOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_invitation(
    payload: InvitationCreate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> InvitationOut:
    project, actor = ctx
    require_permission(actor, PERM_MEMBER_INVITE)

    roles = _validate_roles(payload.default_roles)
    # Non-owners cannot mint owner invites
    if "owner" in roles and "owner" not in (actor.roles or []):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="仅 Owner 可签发包含 Owner 角色的邀请")

    expires_at = (
        datetime.now(UTC) + timedelta(hours=payload.expires_in_hours)
        if payload.expires_in_hours
        else None
    )
    inv = ProjectInvitation(
        project_id=project.id,
        code=generate_invite_code(),
        default_roles=roles,
        max_uses=payload.max_uses,
        expires_at=expires_at,
        created_by_id=actor.user_id,
    )
    db.add(inv)
    await record_audit(
        db,
        project.id,
        actor,
        action="invitation.created",
        resource_type="invitation",
        resource_id=inv.id,
        details={"default_roles": roles, "max_uses": payload.max_uses},
    )
    await db.commit()
    await db.refresh(inv)
    out = InvitationOut.model_validate(inv)
    out.invite_url = f"{settings.frontend_base_url.rstrip('/')}/invite/{inv.code}"
    return out


@router.get("/projects/{project_id}/invitations", response_model=list[InvitationOut])
async def list_invitations(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[InvitationOut]:
    project, actor = ctx
    require_permission(actor, PERM_MEMBER_INVITE)
    invs = (
        await db.execute(
            select(ProjectInvitation)
            .where(ProjectInvitation.project_id == project.id)
            .order_by(desc(ProjectInvitation.created_at))
        )
    ).scalars().all()
    results = []
    for inv in invs:
        item = InvitationOut.model_validate(inv)
        item.invite_url = f"{settings.frontend_base_url.rstrip('/')}/invite/{inv.code}"
        results.append(item)
    return results


@router.delete("/projects/{project_id}/invitations/{invitation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_invitation(
    invitation_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> None:
    project, actor = ctx
    require_permission(actor, PERM_MEMBER_INVITE)
    inv = await db.get(ProjectInvitation, invitation_id)
    if not inv or inv.project_id != project.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="邀请不存在")
    inv.revoked = True
    await db.commit()


@router.post("/invitations/{code}/accept", response_model=InvitationAcceptResponse)
async def accept_invitation(
    code: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> InvitationAcceptResponse:
    res = await db.execute(select(ProjectInvitation).where(ProjectInvitation.code == code.strip()))
    inv = res.scalar_one_or_none()
    if not inv or inv.revoked:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="邀请码无效或已失效")

    now = datetime.now(UTC)
    if inv.expires_at:
        exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=UTC)
        if exp < now:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="邀请链接已过期")
    if inv.max_uses is not None and inv.use_count >= inv.max_uses:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="邀请码使用次数已达上限")

    project = await db.get(Project, inv.project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="对应项目不存在")

    existing = (
        await db.execute(
            select(ProjectMember).where(
                ProjectMember.project_id == project.id,
                ProjectMember.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if existing:
        return InvitationAcceptResponse(
            project_id=project.id,
            project_name=project.name,
            roles=list(existing.roles),
            already_member=True,
        )

    member = ProjectMember(
        project_id=project.id,
        user_id=current_user.id,
        roles=list(inv.default_roles),
        custom_permissions=[],
    )
    db.add(member)
    inv.use_count += 1

    actor = ActorContext(
        user_id=current_user.id,
        email=current_user.email,
        display_name=current_user.display_name,
        project_id=project.id,
        roles=list(inv.default_roles),
        permissions=compute_member_permissions(inv.default_roles),
    )
    await record_audit(
        db,
        project.id,
        actor,
        action="member.joined",
        resource_type="member",
        resource_id=current_user.id,
        details={"via_invite_code": inv.code, "roles": inv.default_roles},
    )
    await db.commit()

    await emit_project_event(
        db,
        project.id,
        "member.joined",
        {"user_id": current_user.id, "display_name": current_user.display_name, "roles": inv.default_roles},
        actor=actor,
    )
    return InvitationAcceptResponse(
        project_id=project.id,
        project_name=project.name,
        roles=list(inv.default_roles),
        already_member=False,
    )


# --- Contracts (Shared Read-only Specs / Blueprints) ---
@router.get("/projects/{project_id}/contracts", response_model=list[ContractOut])
async def list_contracts(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[ContractOut]:
    project, actor = ctx
    require_permission(actor, PERM_CONTRACT_READ)
    items = (
        await db.execute(
            select(Contract).where(Contract.project_id == project.id).order_by(desc(Contract.updated_at))
        )
    ).scalars().all()
    return [ContractOut.model_validate(c) for c in items]


@router.post(
    "/projects/{project_id}/contracts",
    response_model=ContractOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_contract(
    payload: ContractCreate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> ContractOut:
    project, actor = ctx
    require_permission(actor, PERM_CONTRACT_WRITE)

    slug = payload.slug.strip().lower().replace(" ", "-")
    dup = (
        await db.execute(select(Contract).where(Contract.project_id == project.id, Contract.slug == slug))
    ).scalar_one_or_none()
    if dup:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"契约标识「{slug}」已存在")

    contract = Contract(
        project_id=project.id,
        title=payload.title.strip(),
        slug=slug,
        summary=payload.summary.strip(),
        content=payload.content,
        version=1,
        created_by_id=actor.user_id,
        updated_by_id=actor.user_id,
    )
    db.add(contract)
    await db.flush()

    rev = ContractRevision(
        contract_id=contract.id,
        version=1,
        content=payload.content,
        change_note="初始版本",
        edited_by_user_id=actor.user_id,
        edited_by_agent_token_id=actor.agent_token_id,
    )
    db.add(rev)

    await record_audit(
        db,
        project.id,
        actor,
        action="contract.created",
        resource_type="contract",
        resource_id=contract.id,
        details={"slug": contract.slug, "title": contract.title, "version": 1},
    )
    await db.commit()
    await db.refresh(contract)

    await emit_project_event(
        db,
        project.id,
        "contract.created",
        {"contract_id": contract.id, "slug": contract.slug, "title": contract.title, "version": 1},
        actor=actor,
    )
    return ContractOut.model_validate(contract)


@router.patch("/projects/{project_id}/contracts/{contract_id}", response_model=ContractOut)
async def update_contract(
    contract_id: str,
    payload: ContractUpdate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> ContractOut:
    project, actor = ctx
    require_permission(actor, PERM_CONTRACT_WRITE)

    contract = await db.get(Contract, contract_id)
    if not contract or contract.project_id != project.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="公共契约不存在")

    content_changed = payload.content is not None and payload.content != contract.content
    if payload.title is not None:
        contract.title = payload.title.strip()
    if payload.summary is not None:
        contract.summary = payload.summary.strip()
    if payload.status is not None:
        contract.status = payload.status
    if payload.content is not None:
        contract.content = payload.content

    if content_changed:
        contract.version += 1
        db.add(
            ContractRevision(
                contract_id=contract.id,
                version=contract.version,
                content=contract.content,
                change_note=payload.change_note.strip() or f"更新至 v{contract.version}",
                edited_by_user_id=actor.user_id,
                edited_by_agent_token_id=actor.agent_token_id,
            )
        )
    contract.updated_by_id = actor.user_id

    await record_audit(
        db,
        project.id,
        actor,
        action="contract.updated",
        resource_type="contract",
        resource_id=contract.id,
        details={"slug": contract.slug, "version": contract.version, "change_note": payload.change_note},
    )
    await db.commit()
    await db.refresh(contract)

    await emit_project_event(
        db,
        project.id,
        "contract.updated",
        {"contract_id": contract.id, "slug": contract.slug, "title": contract.title, "version": contract.version},
        actor=actor,
    )
    return ContractOut.model_validate(contract)


@router.get("/projects/{project_id}/contracts/{contract_id}/revisions", response_model=list[ContractRevisionOut])
async def list_contract_revisions(
    contract_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[ContractRevisionOut]:
    project, actor = ctx
    require_permission(actor, PERM_CONTRACT_READ)
    contract = await db.get(Contract, contract_id)
    if not contract or contract.project_id != project.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="公共契约不存在")
    revs = (
        await db.execute(
            select(ContractRevision)
            .where(ContractRevision.contract_id == contract_id)
            .order_by(desc(ContractRevision.version))
        )
    ).scalars().all()
    return [ContractRevisionOut.model_validate(r) for r in revs]


# --- Audit Logs ---
@router.get("/projects/{project_id}/audit-logs", response_model=list[AuditLogOut])
async def list_audit_logs(
    limit: int = Query(default=50, ge=1, le=200),
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[AuditLogOut]:
    project, actor = ctx
    require_permission(actor, PERM_AUDIT_READ)
    logs = (
        await db.execute(
            select(AuditLog)
            .where(AuditLog.project_id == project.id)
            .order_by(desc(AuditLog.created_at))
            .limit(limit)
        )
    ).scalars().all()

    user_ids = {log.actor_user_id for log in logs if log.actor_user_id}
    user_map: dict[str, str] = {}
    if user_ids:
        users = (await db.execute(select(User).where(User.id.in_(user_ids)))).scalars().all()
        user_map = {u.id: u.display_name for u in users}

    out = []
    for log in logs:
        item = AuditLogOut.model_validate(log)
        item.actor_user_name = user_map.get(log.actor_user_id or "", "系统")
        out.append(item)
    return out
