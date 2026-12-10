from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.auditor import auto_audit
from app.domain.conflicts import (
    find_out_of_bounds_scopes,
    find_overlapping_scope_pairs,
    find_parent_scope_violations,
    normalize_scope,
)
from app.domain.dag import (
    are_tasks_ordered,
    build_dependency_maps,
    get_effective_direct_deps,
    has_cycle,
)
from app.domain.events import emit_project_event, record_audit
from app.models import (
    ConflictRecord,
    Project,
    Task,
    TaskDependency,
    TaskReview,
    TaskSubmission,
)
from app.rbac import (
    PERM_TASK_APPROVE,
    PERM_TASK_CLAIM,
    PERM_TASK_DRAFT,
    PERM_TASK_MANAGE,
    PERM_TASK_PUBLISH,
    PERM_TASK_RELEASE_LEASE,
    PERM_TASK_REVIEW,
    PERM_TASK_SUBMIT,
    PERM_TASK_WAIVE_SCOPE,
    ActorContext,
)
from app.schemas import (
    MAX_TEST_OUTPUT_TAIL_LENGTH,
    ConflictCheckResult,
    ConflictDetail,
    ReviewCreate,
    SubmissionCreate,
    TaskCreate,
    TaskOut,
    TaskSplitRequest,
    TaskUpdate,
)


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


async def _load_project_graph(db: AsyncSession, project_id: str) -> tuple[list[Task], list[TaskDependency]]:
    tasks = (
        await db.execute(select(Task).where(Task.project_id == project_id).order_by(Task.created_at))
    ).scalars().all()
    deps = (
        await db.execute(select(TaskDependency).where(TaskDependency.project_id == project_id))
    ).scalars().all()
    return list(tasks), list(deps)


def _normalize_scopes(scopes: list[str]) -> list[str]:
    clean: list[str] = []
    for s in scopes:
        ns = normalize_scope(s)
        if ns and ns not in clean:
            clean.append(ns)
    return clean


def serialize_tasks(tasks: list[Task], deps: list[TaskDependency]) -> list[TaskOut]:
    direct_deps, children_map, _ = build_dependency_maps(tasks, deps)
    now = _utcnow()
    result: list[TaskOut] = []
    for t in tasks:
        children = sorted(children_map.get(t.id, set()))
        exp = _as_utc(t.lease_expires_at)
        is_expired = bool(t.status == "in_progress" and exp and exp < now)
        result.append(
            TaskOut(
                id=t.id,
                project_id=t.project_id,
                parent_id=t.parent_id,
                title=t.title,
                description=t.description,
                goal_alignment=t.goal_alignment,
                status=t.status,
                priority=t.priority,
                exclusive_scopes=list(t.exclusive_scopes or []),
                read_scopes=list(t.read_scopes or []),
                acceptance_criteria=list(t.acceptance_criteria or []),
                assignee_user_id=t.assignee_user_id,
                claimed_by_user_id=t.claimed_by_user_id,
                claimed_by_agent_token_id=t.claimed_by_agent_token_id,
                lease_expires_at=t.lease_expires_at,
                lease_stalled_alerted=t.lease_stalled_alerted,
                pending_human_publish=t.pending_human_publish,
                created_by_user_id=t.created_by_user_id,
                created_by_agent_token_id=t.created_by_agent_token_id,
                created_at=t.created_at,
                updated_at=t.updated_at,
                depends_on_task_ids=sorted(direct_deps.get(t.id, set())),
                child_ids=children,
                is_leaf=len(children) == 0,
                is_lease_expired=is_expired,
            )
        )
    return result


async def check_conflicts(
    db: AsyncSession,
    project_id: str,
    target_task_id: str | None = None,
    include_drafts: bool = False,
) -> ConflictCheckResult:
    tasks, deps = await _load_project_graph(db, project_id)
    task_map = {t.id: t for t in tasks}
    direct_deps, children_map, ancestors_map = build_dependency_maps(tasks, deps)
    conflicts: list[ConflictDetail] = []

    if has_cycle(tasks, deps):
        conflicts.append(
            ConflictDetail(
                conflict_type="cycle_dependency",
                task_id=target_task_id or (tasks[0].id if tasks else ""),
                message="检测到循环依赖：任务之间不能形成互相等待的闭环",
            )
        )

    # Check parent-child scope subset rule
    for t in tasks:
        if target_task_id and t.id != target_task_id and target_task_id not in ancestors_map.get(t.id, []):
            continue
        if t.parent_id and t.parent_id in task_map:
            parent = task_map[t.parent_id]
            violations = find_parent_scope_violations(t.exclusive_scopes or [], parent.exclusive_scopes or [])
            if violations:
                conflicts.append(
                    ConflictDetail(
                        conflict_type="parent_scope_violation",
                        task_id=t.id,
                        related_task_id=parent.id,
                        related_task_title=parent.title,
                        overlapping_scopes=violations,
                        message=f"子任务「{t.title}」的领地 {violations} 超出了父任务「{parent.title}」划定的领地范围",
                    )
                )

    # Active leaf tasks (non-done; include target task even if draft)
    leaf_tasks = [t for t in tasks if len(children_map.get(t.id, set())) == 0]
    candidate_leaves = [
        t
        for t in leaf_tasks
        if t.status != "done" and (include_drafts or t.status != "draft" or t.id == target_task_id)
    ]

    # If target_task_id is a parent task, also include its draft descendant leaves
    target_descendants: set[str] = set()
    if target_task_id:
        for t in leaf_tasks:
            if t.id == target_task_id or target_task_id in ancestors_map.get(t.id, []):
                target_descendants.add(t.id)
                if t not in candidate_leaves and t.status != "done":
                    candidate_leaves.append(t)

    seen_pairs: set[tuple[str, str]] = set()
    for i, a in enumerate(candidate_leaves):
        for b in candidate_leaves[i + 1 :]:
            if target_task_id and a.id not in target_descendants and b.id not in target_descendants:
                continue
            pair = (a.id, b.id) if a.id < b.id else (b.id, a.id)
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)

            if are_tasks_ordered(a.id, b.id, direct_deps, ancestors_map):
                continue

            overlaps = find_overlapping_scope_pairs(a.exclusive_scopes or [], b.exclusive_scopes or [])
            if overlaps:
                primary = a if (not target_task_id or a.id in target_descendants) else b
                other = b if primary.id == a.id else a
                conflicts.append(
                    ConflictDetail(
                        conflict_type="scope_overlap",
                        task_id=primary.id,
                        related_task_id=other.id,
                        related_task_title=other.title,
                        overlapping_scopes=overlaps,
                        message=(
                            f"并行任务「{primary.title}」与「{other.title}」存在领地重叠：{', '.join(overlaps)}。"
                            "请切分领地，或为两者添加先后依赖关系。"
                        ),
                    )
                )

    return ConflictCheckResult(has_conflicts=len(conflicts) > 0, conflicts=conflicts)


async def _record_conflicts(db: AsyncSession, project_id: str, conflicts: list[ConflictDetail]) -> None:
    for c in conflicts:
        db.add(
            ConflictRecord(
                project_id=project_id,
                conflict_type=c.conflict_type,
                task_id=c.task_id or None,
                related_task_id=c.related_task_id,
                overlapping_scopes=c.overlapping_scopes,
                message=c.message,
                resolution_status="open",
            )
        )


async def create_task_service(
    db: AsyncSession, project: Project, actor: ActorContext, payload: TaskCreate
) -> TaskOut:
    if not (actor.has_permission(PERM_TASK_MANAGE) or actor.has_permission(PERM_TASK_DRAFT)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少创建任务的权限")

    tasks, deps = await _load_project_graph(db, project.id)
    task_map = {t.id: t for t in tasks}

    excl = _normalize_scopes(payload.exclusive_scopes)
    reads = _normalize_scopes(payload.read_scopes)

    parent: Task | None = None
    if payload.parent_id:
        parent = task_map.get(payload.parent_id)
        if not parent:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="指定的父任务不存在")
        if parent.status == "done":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="已完成的父任务不能再新增子任务")
        violations = find_parent_scope_violations(excl, parent.exclusive_scopes or [])
        if violations:
            msg = f"子任务领地 {violations} 超出父任务「{parent.title}」的领地范围 {parent.exclusive_scopes}"
            db.add(
                ConflictRecord(
                    project_id=project.id,
                    conflict_type="parent_scope_violation",
                    task_id=parent.id,
                    overlapping_scopes=violations,
                    message=msg,
                    resolution_status="open",
                )
            )
            await db.commit()
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=msg)

    for dep_id in payload.depends_on_task_ids:
        if dep_id not in task_map:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"前置依赖任务不存在：{dep_id}")

    task = Task(
        project_id=project.id,
        parent_id=payload.parent_id,
        title=payload.title.strip(),
        description=payload.description.strip(),
        goal_alignment=payload.goal_alignment.strip()
        or (f"承接父任务「{parent.title}」" if parent else ""),
        status="draft",
        priority=payload.priority,
        exclusive_scopes=excl,
        read_scopes=reads,
        acceptance_criteria=[c.model_dump() for c in payload.acceptance_criteria],
        assignee_user_id=payload.assignee_user_id,
        created_by_user_id=actor.user_id,
        created_by_agent_token_id=actor.agent_token_id,
    )
    db.add(task)
    await db.flush()

    # If parent was a leaf with an active lease, release leaf lease because it is now a container
    if parent and parent.claimed_by_user_id:
        parent.claimed_by_user_id = None
        parent.claimed_by_agent_token_id = None
        parent.lease_expires_at = None

    new_deps: list[TaskDependency] = []
    for dep_id in sorted(set(payload.depends_on_task_ids)):
        d = TaskDependency(project_id=project.id, task_id=task.id, depends_on_task_id=dep_id)
        db.add(d)
        new_deps.append(d)

    if has_cycle(tasks + [task], deps + new_deps):
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="添加的前置依赖会导致循环依赖，已拦截")

    await record_audit(
        db,
        project.id,
        actor,
        action="task.created",
        resource_type="task",
        resource_id=task.id,
        details={"title": task.title, "parent_id": task.parent_id, "exclusive_scopes": task.exclusive_scopes},
    )
    await db.commit()

    all_tasks, all_deps = await _load_project_graph(db, project.id)
    out = next(t for t in serialize_tasks(all_tasks, all_deps) if t.id == task.id)
    await emit_project_event(
        db,
        project.id,
        "task.created",
        {"task_id": task.id, "title": task.title, "parent_id": task.parent_id},
        actor=actor,
    )
    return out


async def split_task_service(
    db: AsyncSession, project: Project, actor: ActorContext, parent_id: str, payload: TaskSplitRequest
) -> list[TaskOut]:
    if not actor.has_permission(PERM_TASK_MANAGE):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少拆解任务的权限（task:manage）")

    parent = await db.get(Task, parent_id)
    if not parent or parent.project_id != project.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="父任务不存在")

    created: list[TaskOut] = []
    for sub in payload.subtasks:
        sub_payload = sub.model_copy(update={"parent_id": parent_id})
        item = await create_task_service(db, project, actor, sub_payload)
        created.append(item)
    return created


async def update_task_service(
    db: AsyncSession, project: Project, actor: ActorContext, task_id: str, payload: TaskUpdate
) -> TaskOut:
    if not actor.has_permission(PERM_TASK_MANAGE):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少编辑任务的权限（task:manage）")

    tasks, deps = await _load_project_graph(db, project.id)
    task_map = {t.id: t for t in tasks}
    task = task_map.get(task_id)
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")

    if payload.title is not None:
        task.title = payload.title.strip()
    if payload.description is not None:
        task.description = payload.description.strip()
    if payload.goal_alignment is not None:
        task.goal_alignment = payload.goal_alignment.strip()
    if payload.priority is not None:
        task.priority = payload.priority
    if payload.exclusive_scopes is not None:
        new_excl = _normalize_scopes(payload.exclusive_scopes)
        if task.parent_id and task.parent_id in task_map:
            parent = task_map[task.parent_id]
            violations = find_parent_scope_violations(new_excl, parent.exclusive_scopes or [])
            if violations:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"领地 {violations} 超出父任务「{parent.title}」的领地范围",
                )
        task.exclusive_scopes = new_excl
        # If task is already active (non-draft, non-done), verify no parallel conflict introduced
        if task.status not in ("draft", "done"):
            await db.flush()
            check = await check_conflicts(db, project.id, target_task_id=task.id)
            if check.has_conflicts:
                await db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={"message": "修改领地后引发并行任务冲突", "conflicts": [c.model_dump() for c in check.conflicts]},
                )
    if payload.read_scopes is not None:
        task.read_scopes = _normalize_scopes(payload.read_scopes)
    if payload.acceptance_criteria is not None:
        task.acceptance_criteria = [c.model_dump() for c in payload.acceptance_criteria]
    if payload.assignee_user_id is not None:
        task.assignee_user_id = payload.assignee_user_id or None

    await record_audit(
        db,
        project.id,
        actor,
        action="task.updated",
        resource_type="task",
        resource_id=task.id,
        details={"title": task.title, "exclusive_scopes": task.exclusive_scopes},
    )
    await db.commit()
    all_tasks, all_deps = await _load_project_graph(db, project.id)
    return next(t for t in serialize_tasks(all_tasks, all_deps) if t.id == task.id)


async def update_dependencies_service(
    db: AsyncSession, project: Project, actor: ActorContext, task_id: str, dep_ids: list[str]
) -> TaskOut:
    if not actor.has_permission(PERM_TASK_MANAGE):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少修改任务依赖的权限（task:manage）")

    tasks, deps = await _load_project_graph(db, project.id)
    task_map = {t.id: t for t in tasks}
    if task_id not in task_map:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")

    clean_ids = sorted(set(dep_ids))
    for did in clean_ids:
        if did == task_id:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="任务不能依赖自身")
        if did not in task_map:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"前置依赖任务不存在：{did}")

    remaining_deps = [d for d in deps if d.task_id != task_id]
    proposed_edges = [(task_id, did) for did in clean_ids]
    if has_cycle(tasks, remaining_deps, extra_edges=proposed_edges):
        db.add(
            ConflictRecord(
                project_id=project.id,
                conflict_type="cycle_dependency",
                task_id=task_id,
                message=f"为任务「{task_map[task_id].title}」设置依赖会形成循环等待，已拦截",
                resolution_status="open",
            )
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="该依赖配置会形成循环依赖，已拦截")

    existing_for_task = (
        await db.execute(select(TaskDependency).where(TaskDependency.task_id == task_id))
    ).scalars().all()
    for row in existing_for_task:
        await db.delete(row)
    await db.flush()

    for did in clean_ids:
        db.add(TaskDependency(project_id=project.id, task_id=task_id, depends_on_task_id=did))

    await record_audit(
        db,
        project.id,
        actor,
        action="task.dependencies_updated",
        resource_type="task",
        resource_id=task_id,
        details={"depends_on_task_ids": clean_ids},
    )
    await db.flush()
    await _propagate_states(db, project, actor)
    await db.commit()

    all_tasks, all_deps = await _load_project_graph(db, project.id)
    return next(t for t in serialize_tasks(all_tasks, all_deps) if t.id == task_id)


async def _propagate_states(db: AsyncSession, project: Project, actor: ActorContext | None) -> list[dict]:
    """Recompute blocked->ready unlocks and bottom-up parent auto-completion."""
    events_to_emit: list[dict] = []
    changed = True
    while changed:
        changed = False
        tasks, deps = await _load_project_graph(db, project.id)
        task_map = {t.id: t for t in tasks}
        direct_deps, children_map, ancestors_map = build_dependency_maps(tasks, deps)

        # 1. Leaf tasks: blocked <-> ready based on effective dependencies
        for t in tasks:
            is_leaf = len(children_map.get(t.id, set())) == 0
            if not is_leaf:
                continue
            if t.status in ("blocked", "ready"):
                eff_deps = get_effective_direct_deps(t.id, direct_deps, ancestors_map)
                all_done = all(task_map[d].status == "done" for d in eff_deps if d in task_map)
                if t.status == "blocked" and all_done:
                    t.status = "ready"
                    changed = True
                    events_to_emit.append(
                        {"type": "task.ready", "data": {"task_id": t.id, "title": t.title}}
                    )
                elif t.status == "ready" and not all_done:
                    t.status = "blocked"
                    changed = True

        # 2. Parent tasks: aggregate child status bottom-up
        for t in tasks:
            child_ids = children_map.get(t.id, set())
            if not child_ids or t.status in ("draft", "done"):
                continue
            children = [task_map[cid] for cid in child_ids]
            if all(c.status == "done" for c in children):
                if t.acceptance_criteria:
                    if t.status != "in_review":
                        t.status = "in_review"
                        changed = True
                        events_to_emit.append(
                            {
                                "type": "task.parent_ready_for_review",
                                "data": {"task_id": t.id, "title": t.title},
                            }
                        )
                else:
                    t.status = "done"
                    changed = True
                    await record_audit(
                        db,
                        project.id,
                        actor,
                        action="task.auto_completed",
                        resource_type="task",
                        resource_id=t.id,
                        details={"reason": "所有子任务均已验收通过"},
                    )
                    events_to_emit.append(
                        {
                            "type": "task.completed",
                            "data": {"task_id": t.id, "title": t.title, "auto_completed": True},
                        }
                    )
            elif any(c.status in ("in_progress", "in_review", "done", "rejected") for c in children):
                if t.status in ("blocked", "ready"):
                    t.status = "in_progress"
                    changed = True

        if changed:
            await db.flush()

    return events_to_emit


async def publish_task_service(
    db: AsyncSession, project: Project, actor: ActorContext, task_id: str
) -> TaskOut:
    if not actor.has_permission(PERM_TASK_PUBLISH):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少发布任务的权限（task:publish）")

    tasks, deps = await _load_project_graph(db, project.id)
    task_map = {t.id: t for t in tasks}
    task = task_map.get(task_id)
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")
    if task.status != "draft":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="只有草稿状态的任务才能发布")

    # Goal alignment check for top-level tasks
    if task.parent_id is None and not (task.goal_alignment or "").strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="顶层任务发布前必须填写「如何服务项目总目标（goal_alignment）」",
        )

    # Run hard conflict detection
    check = await check_conflicts(db, project.id, target_task_id=task.id)
    if check.has_conflicts:
        await _record_conflicts(db, project.id, check.conflicts)
        await db.commit()
        await emit_project_event(
            db,
            project.id,
            "conflict.detected",
            {"task_id": task.id, "conflicts": [c.model_dump() for c in check.conflicts]},
            actor=actor,
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "message": "任务发布前冲突体检未通过，已硬拦截",
                "conflicts": [c.model_dump() for c in check.conflicts],
            },
        )

    # Human gate check
    if project.settings.get("require_human_task_publish") and actor.is_agent:
        task.pending_human_publish = True
        await record_audit(
            db,
            project.id,
            actor,
            action="task.publish_requested",
            resource_type="task",
            resource_id=task.id,
            details={"title": task.title, "awaiting_human_confirmation": True},
        )
        await db.commit()
        await emit_project_event(
            db,
            project.id,
            "task.publish_requested",
            {"task_id": task.id, "title": task.title},
            actor=actor,
        )
        all_tasks, all_deps = await _load_project_graph(db, project.id)
        return next(t for t in serialize_tasks(all_tasks, all_deps) if t.id == task.id)

    direct_deps, children_map, ancestors_map = build_dependency_maps(tasks, deps)

    # Publish target task and any draft descendants under it
    to_publish = [task]
    for t in tasks:
        if t.id != task.id and task.id in ancestors_map.get(t.id, []) and t.status == "draft":
            to_publish.append(t)

    for t in to_publish:
        t.pending_human_publish = False
        is_leaf = len(children_map.get(t.id, set())) == 0
        if not is_leaf:
            t.status = "blocked"
        else:
            eff_deps = get_effective_direct_deps(t.id, direct_deps, ancestors_map)
            all_done = all(task_map[d].status == "done" for d in eff_deps if d in task_map)
            t.status = "ready" if all_done else "blocked"

    await record_audit(
        db,
        project.id,
        actor,
        action="task.published",
        resource_type="task",
        resource_id=task.id,
        details={"title": task.title, "published_count": len(to_publish), "new_status": task.status},
    )
    await db.flush()
    extra_events = await _propagate_states(db, project, actor)
    await db.commit()

    await emit_project_event(
        db,
        project.id,
        "task.published",
        {"task_id": task.id, "title": task.title, "status": task.status},
        actor=actor,
    )
    if task.status == "ready":
        await emit_project_event(
            db,
            project.id,
            "task.ready",
            {"task_id": task.id, "title": task.title},
            actor=actor,
        )
    for ev in extra_events:
        await emit_project_event(db, project.id, ev["type"], ev["data"], actor=actor)

    for published in to_publish:
        await auto_audit(db, project.id, actor, "task_alignment", published.id)
    all_tasks, all_deps = await _load_project_graph(db, project.id)
    return next(t for t in serialize_tasks(all_tasks, all_deps) if t.id == task.id)


async def scan_expired_leases(db: AsyncSession, project: Project) -> list[str]:
    """Check expired leases: auto-release if configured, else flag stalled alert."""
    now = _utcnow()
    tasks = (
        await db.execute(
            select(Task).where(Task.project_id == project.id, Task.status == "in_progress")
        )
    ).scalars().all()
    auto_release = bool(project.settings.get("lease_auto_release", False))
    affected_ids: list[str] = []

    for t in tasks:
        exp = _as_utc(t.lease_expires_at)
        if exp and exp < now:
            affected_ids.append(t.id)
            if auto_release:
                t.status = "ready"
                t.claimed_by_user_id = None
                t.claimed_by_agent_token_id = None
                t.lease_expires_at = None
                t.lease_stalled_alerted = False
                await record_audit(
                    db,
                    project.id,
                    None,
                    action="task.lease_auto_released",
                    resource_type="task",
                    resource_id=t.id,
                    details={"title": t.title},
                )
                await emit_project_event(
                    db,
                    project.id,
                    "task.lease_auto_released",
                    {"task_id": t.id, "title": t.title},
                    actor=None,
                )
            elif not t.lease_stalled_alerted:
                t.lease_stalled_alerted = True
                await emit_project_event(
                    db,
                    project.id,
                    "task.lease_stalled",
                    {"task_id": t.id, "title": t.title, "claimed_by_user_id": t.claimed_by_user_id},
                    actor=None,
                )

    if affected_ids:
        await db.commit()
    return affected_ids


async def claim_task_service(
    db: AsyncSession, project: Project, actor: ActorContext, task_id: str
) -> TaskOut:
    if not actor.has_permission(PERM_TASK_CLAIM):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少认领任务的权限（task:claim）")

    await scan_expired_leases(db, project)
    tasks, deps = await _load_project_graph(db, project.id)
    task_map = {t.id: t for t in tasks}
    _, children_map, _ = build_dependency_maps(tasks, deps)
    task = task_map.get(task_id)
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")

    if len(children_map.get(task.id, set())) > 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="该任务已拆出子任务，仅可认领最底层的叶子任务",
        )
    if task.status not in ("ready", "rejected"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"当前任务状态为「{task.status}」，只有就绪（ready）或被打回（rejected）的任务可认领",
        )
    if task.assignee_user_id and task.assignee_user_id != actor.user_id and not actor.has_permission(PERM_TASK_MANAGE):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="该任务已指派给其他成员")

    # Runtime belt-and-suspenders lock check against active in_progress / in_review tasks
    for other in tasks:
        if other.id == task.id or other.status not in ("in_progress", "in_review"):
            continue
        if len(children_map.get(other.id, set())) > 0:
            continue
        overlaps = find_overlapping_scope_pairs(task.exclusive_scopes or [], other.exclusive_scopes or [])
        if overlaps:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"领地锁冲突：任务「{other.title}」正在占用重叠领地 {', '.join(overlaps)}",
            )

    timeout_min = int(project.settings.get("lease_timeout_minutes", 120))
    task.status = "in_progress"
    task.claimed_by_user_id = actor.user_id
    task.claimed_by_agent_token_id = actor.agent_token_id
    task.lease_expires_at = _utcnow() + timedelta(minutes=timeout_min)
    task.lease_stalled_alerted = False

    await record_audit(
        db,
        project.id,
        actor,
        action="task.claimed",
        resource_type="task",
        resource_id=task.id,
        details={"title": task.title, "lease_expires_at": task.lease_expires_at.isoformat()},
    )
    await db.flush()
    await _propagate_states(db, project, actor)
    await db.commit()

    await emit_project_event(
        db,
        project.id,
        "task.claimed",
        {
            "task_id": task.id,
            "title": task.title,
            "claimed_by_user_id": actor.user_id,
            "claimed_by_agent": actor.agent_name,
        },
        actor=actor,
    )
    all_tasks, all_deps = await _load_project_graph(db, project.id)
    return next(t for t in serialize_tasks(all_tasks, all_deps) if t.id == task.id)


async def renew_lease_service(
    db: AsyncSession, project: Project, actor: ActorContext, task_id: str, extend_minutes: int | None = None
) -> TaskOut:
    task = await db.get(Task, task_id)
    if not task or task.project_id != project.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")
    if task.status != "in_progress":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="仅进行中的任务可续期租约")
    if task.claimed_by_user_id != actor.user_id and not actor.has_permission(PERM_TASK_MANAGE):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="仅任务认领人或 PM 可续期租约")

    mins = extend_minutes or int(project.settings.get("lease_timeout_minutes", 120))
    task.lease_expires_at = _utcnow() + timedelta(minutes=mins)
    task.lease_stalled_alerted = False
    await db.commit()

    all_tasks, all_deps = await _load_project_graph(db, project.id)
    return next(t for t in serialize_tasks(all_tasks, all_deps) if t.id == task.id)


async def release_lease_service(
    db: AsyncSession, project: Project, actor: ActorContext, task_id: str, reason: str = ""
) -> TaskOut:
    task = await db.get(Task, task_id)
    if not task or task.project_id != project.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")
    if task.status != "in_progress":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="仅进行中的任务可释放租约")
    is_owner_of_lease = task.claimed_by_user_id == actor.user_id
    if not is_owner_of_lease and not actor.has_permission(PERM_TASK_RELEASE_LEASE):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权释放他人的任务锁")

    task.status = "ready"
    task.claimed_by_user_id = None
    task.claimed_by_agent_token_id = None
    task.lease_expires_at = None
    task.lease_stalled_alerted = False

    await record_audit(
        db,
        project.id,
        actor,
        action="task.lease_released",
        resource_type="task",
        resource_id=task.id,
        details={"title": task.title, "reason": reason},
    )
    await db.commit()
    await emit_project_event(
        db,
        project.id,
        "task.lease_released",
        {"task_id": task.id, "title": task.title, "reason": reason},
        actor=actor,
    )
    all_tasks, all_deps = await _load_project_graph(db, project.id)
    return next(t for t in serialize_tasks(all_tasks, all_deps) if t.id == task.id)


async def submit_deliverable_service(
    db: AsyncSession, project: Project, actor: ActorContext, task_id: str, payload: SubmissionCreate
) -> TaskSubmission:
    if not actor.has_permission(PERM_TASK_SUBMIT):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少提交交付物的权限（task:submit）")

    tasks, deps = await _load_project_graph(db, project.id)
    _, children_map, _ = build_dependency_maps(tasks, deps)
    task = next((t for t in tasks if t.id == task_id), None)
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")

    if len(children_map.get(task.id, set())) > 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="父任务无需直接提交交付物，请提交其子任务")
    if task.status not in ("in_progress", "rejected"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"当前任务状态为「{task.status}」，请先认领任务进入进行中后再提交",
        )
    if task.claimed_by_user_id and task.claimed_by_user_id != actor.user_id and not actor.has_permission(PERM_TASK_MANAGE):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="只能由任务认领人（或其 Agent）提交交付物")

    changed = _normalize_scopes(payload.changed_scopes)
    oob = find_out_of_bounds_scopes(changed, task.exclusive_scopes or []) if changed else []

    metadata = payload.verification_metadata
    verification = metadata.model_dump(mode="json", exclude_unset=True) if metadata is not None else None
    if verification is not None and isinstance(verification.get("test_output_tail"), str):
        verification["test_output_tail"] = verification["test_output_tail"][-MAX_TEST_OUTPUT_TAIL_LENGTH:]

    sub_status = "scope_blocked" if oob else "pending_review"
    sub = TaskSubmission(
        project_id=project.id,
        task_id=task.id,
        submitted_by_user_id=actor.user_id,
        submitted_by_agent_token_id=actor.agent_token_id,
        summary=payload.summary.strip(),
        deliverable_markdown=payload.deliverable_markdown,
        git_repo_url=payload.git_repo_url,
        git_branch=payload.git_branch,
        git_commit_sha=payload.git_commit_sha,
        pr_url=payload.pr_url,
        attachments=[a.model_dump() for a in payload.attachments],
        changed_scopes=changed,
        out_of_bounds_scopes=oob,
        evidence_items=[e.model_dump() for e in payload.evidence_items],
        verification_source=payload.verification_source,
        verification_metadata=verification,
        status=sub_status,
    )
    db.add(sub)
    await db.flush()
    submission_details = {"task_id": task.id, "verification_source": sub.verification_source}

    if oob:
        msg = f"任务「{task.title}」提交的改动包含越界路径/标签：{', '.join(oob)}（允许领地：{task.exclusive_scopes}）"
        db.add(
            ConflictRecord(
                project_id=project.id,
                conflict_type="out_of_bounds_change",
                task_id=task.id,
                overlapping_scopes=oob,
                message=msg,
                resolution_status="open",
            )
        )
        await record_audit(
            db,
            project.id,
            actor,
            action="submission.scope_blocked",
            resource_type="submission",
            resource_id=sub.id,
            details={**submission_details, "out_of_bounds_scopes": oob},
        )
        await db.commit()
        await db.refresh(sub)
        blocked_details = {**submission_details, "submission_id": sub.id, "out_of_bounds_scopes": oob}
        await emit_project_event(
            db,
            project.id,
            "conflict.detected",
            {**blocked_details, "conflict_type": "out_of_bounds_change"},
            actor=actor,
        )
        await emit_project_event(
            db,
            project.id,
            "submission.scope_blocked",
            blocked_details,
            actor=actor,
        )
        await auto_audit(db, project.id, actor, "submission_review", sub.id)
        return sub

    task.status = "in_review"
    await record_audit(
        db,
        project.id,
        actor,
        action="submission.created",
        resource_type="submission",
        resource_id=sub.id,
        details={**submission_details, "summary": sub.summary, "changed_scopes": changed},
    )
    await db.commit()
    await db.refresh(sub)
    await emit_project_event(
        db,
        project.id,
        "submission.created",
        {**submission_details, "title": task.title, "submission_id": sub.id},
        actor=actor,
    )
    await auto_audit(db, project.id, actor, "submission_review", sub.id)
    return sub


async def waive_submission_scope_service(
    db: AsyncSession, project: Project, actor: ActorContext, submission_id: str, reason: str
) -> TaskSubmission:
    if not actor.has_permission(PERM_TASK_WAIVE_SCOPE):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少特批豁免越界的权限（task:waive_scope）")

    sub = await db.get(TaskSubmission, submission_id)
    if not sub or sub.project_id != project.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="提交记录不存在")
    if sub.status != "scope_blocked":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="该提交未处于越界拦截状态")

    task = await db.get(Task, sub.task_id)
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")

    sub.waived_by_user_id = actor.user_id
    sub.waiver_reason = reason.strip()
    sub.waived_at = _utcnow()
    sub.status = "pending_review"
    task.status = "in_review"

    open_conflicts = (
        await db.execute(
            select(ConflictRecord).where(
                ConflictRecord.project_id == project.id,
                ConflictRecord.task_id == task.id,
                ConflictRecord.conflict_type == "out_of_bounds_change",
                ConflictRecord.resolution_status == "open",
            )
        )
    ).scalars().all()
    for c in open_conflicts:
        c.resolution_status = "waived"
        c.resolved_by_user_id = actor.user_id
        c.resolution_note = reason.strip()
        c.resolved_at = _utcnow()

    await record_audit(
        db,
        project.id,
        actor,
        action="submission.scope_waived",
        resource_type="submission",
        resource_id=sub.id,
        details={"task_id": task.id, "out_of_bounds_scopes": sub.out_of_bounds_scopes, "reason": reason.strip()},
    )
    await db.commit()
    await db.refresh(sub)
    await emit_project_event(
        db,
        project.id,
        "conflict.waived",
        {"task_id": task.id, "submission_id": sub.id, "reason": reason.strip()},
        actor=actor,
    )
    return sub


async def review_task_service(
    db: AsyncSession, project: Project, actor: ActorContext, task_id: str, payload: ReviewCreate
) -> tuple[TaskReview, TaskOut]:
    if payload.decision == "approve":
        if not (actor.has_permission(PERM_TASK_APPROVE) or actor.has_permission(PERM_TASK_REVIEW)):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少验收任务的权限")
    else:
        if not actor.has_permission(PERM_TASK_REVIEW):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="缺少评审任务的权限")

    tasks, deps = await _load_project_graph(db, project.id)
    _, children_map, _ = build_dependency_maps(tasks, deps)
    task = next((t for t in tasks if t.id == task_id), None)
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")
    if task.status != "in_review":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"当前任务状态为「{task.status}」，仅待验收（in_review）任务可评审",
        )

    is_leaf = len(children_map.get(task.id, set())) == 0
    sub: TaskSubmission | None = None
    if payload.submission_id:
        sub = await db.get(TaskSubmission, payload.submission_id)
        if not sub or sub.task_id != task.id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="指定的提交记录不存在")
    else:
        sub = (
            await db.execute(
                select(TaskSubmission)
                .where(TaskSubmission.task_id == task.id)
                .order_by(desc(TaskSubmission.created_at))
                .limit(1)
            )
        ).scalar_one_or_none()

    if is_leaf:
        if not sub:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="该任务尚未提交交付物")
        if sub.status == "scope_blocked":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="该提交因改动越界被拦截，需重新提交或由 PM 特批豁免后方可验收",
            )
    elif not sub:
        # Parent integration review without leaf submission: create a synthetic aggregation submission record
        sub = TaskSubmission(
            project_id=project.id,
            task_id=task.id,
            submitted_by_user_id=actor.user_id,
            summary="所有子任务已完成，进入父任务集成验收",
            status="pending_review",
        )
        db.add(sub)
        await db.flush()

    # Enforce required acceptance criteria when approving
    if payload.decision == "approve" and task.acceptance_criteria:
        required_ids = {c["id"] for c in task.acceptance_criteria if c.get("required", True)}
        if required_ids:
            passed_map = {item.criteria_id: item.passed for item in payload.checklist_results}
            missing_or_failed = [cid for cid in required_ids if not passed_map.get(cid, False)]
            if missing_or_failed:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"尚有必填验收标准未勾选通过：{missing_or_failed}",
                )

    require_human = bool(project.settings.get("require_human_acceptance", False))
    actual_decision = payload.decision
    if payload.decision == "approve" and (
        (require_human and actor.is_agent) or not actor.has_permission(PERM_TASK_APPROVE)
    ):
        actual_decision = "pre_approve"

    review = TaskReview(
        project_id=project.id,
        task_id=task.id,
        submission_id=sub.id,
        reviewer_user_id=actor.user_id,
        reviewer_agent_token_id=actor.agent_token_id,
        decision=actual_decision,
        comment=payload.comment.strip(),
        checklist_results=[c.model_dump() for c in payload.checklist_results],
    )
    db.add(review)

    extra_events: list[dict] = []
    if actual_decision == "approve":
        sub.status = "approved"
        task.status = "done"
        task.lease_expires_at = None
        await record_audit(
            db,
            project.id,
            actor,
            action="task.approved",
            resource_type="task",
            resource_id=task.id,
            details={"title": task.title, "submission_id": sub.id, "comment": review.comment},
        )
        await db.flush()
        extra_events = await _propagate_states(db, project, actor)
    elif actual_decision == "pre_approve":
        sub.status = "pre_approved"
        await record_audit(
            db,
            project.id,
            actor,
            action="task.pre_approved",
            resource_type="task",
            resource_id=task.id,
            details={"title": task.title, "submission_id": sub.id, "awaiting_human_signoff": True},
        )
    else:
        sub.status = "rejected"
        task.status = "rejected"
        await record_audit(
            db,
            project.id,
            actor,
            action="task.rejected",
            resource_type="task",
            resource_id=task.id,
            details={"title": task.title, "submission_id": sub.id, "comment": review.comment},
        )

    await db.commit()
    await db.refresh(review)

    event_map = {
        "approve": "task.approved",
        "pre_approve": "task.pre_approved",
        "reject": "task.rejected",
    }
    await emit_project_event(
        db,
        project.id,
        event_map[actual_decision],
        {"task_id": task.id, "title": task.title, "decision": actual_decision, "comment": review.comment},
        actor=actor,
    )
    for ev in extra_events:
        await emit_project_event(db, project.id, ev["type"], ev["data"], actor=actor)

    all_tasks, all_deps = await _load_project_graph(db, project.id)
    updated_task_out = next(t for t in serialize_tasks(all_tasks, all_deps) if t.id == task.id)
    return review, updated_task_out
