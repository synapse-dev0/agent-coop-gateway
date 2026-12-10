from collections import defaultdict, deque
from collections.abc import Callable, Iterator
from functools import cache, partial
from itertools import combinations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.conflicts import find_overlapping_scope_pairs, find_parent_scope_violations
from app.models import ConflictRecord, Task, TaskDependency, User
from app.schemas import TaskDagEdge, TaskDagNode, TaskDagOut, TaskDagSummary


def build_dependency_maps(
    tasks: list[Task], deps: list[TaskDependency]
) -> tuple[dict[str, set[str]], dict[str, set[str]], dict[str, list[str]]]:
    """Return (direct_deps_by_task, children_by_task, ancestors_by_task)."""
    task_map = {t.id: t for t in tasks}
    direct_deps: dict[str, set[str]] = defaultdict(set)
    for d in deps:
        direct_deps[d.task_id].add(d.depends_on_task_id)

    children_map: dict[str, set[str]] = defaultdict(set)
    for t in tasks:
        if t.parent_id and t.parent_id in task_map:
            children_map[t.parent_id].add(t.id)

    ancestors_map: dict[str, list[str]] = {}
    for t in tasks:
        ancs: list[str] = []
        curr = t.parent_id
        seen: set[str] = {t.id}
        while curr and curr in task_map and curr not in seen:
            seen.add(curr)
            ancs.append(curr)
            curr = task_map[curr].parent_id
        ancestors_map[t.id] = ancs

    return direct_deps, children_map, ancestors_map


def get_effective_direct_deps(
    task_id: str,
    direct_deps: dict[str, set[str]],
    ancestors_map: dict[str, list[str]],
) -> set[str]:
    """A task inherits dependencies declared on its ancestors."""
    eff = set(direct_deps.get(task_id, set()))
    for anc in ancestors_map.get(task_id, []):
        eff |= direct_deps.get(anc, set())
    return eff


def has_cycle(
    tasks: list[Task],
    deps: list[TaskDependency],
    extra_edges: list[tuple[str, str]] | None = None,
) -> bool:
    """Return True if the task dependency graph (including ancestor inheritance) has a cycle."""
    task_ids = {t.id for t in tasks}
    direct_deps, _, ancestors_map = build_dependency_maps(tasks, deps)
    if extra_edges:
        for src, dst in extra_edges:
            if src == dst:
                return True
            direct_deps[src].add(dst)

    adj: dict[str, set[str]] = {}
    for tid in task_ids:
        eff = get_effective_direct_deps(tid, direct_deps, ancestors_map)
        if tid in eff:
            return True
        adj[tid] = eff

    # 3-color DFS cycle detection
    color: dict[str, int] = {tid: 0 for tid in task_ids}  # 0=white, 1=gray, 2=black

    def dfs(node: str) -> bool:
        color[node] = 1
        for nxt in adj.get(node, set()):
            if nxt not in color:
                continue
            if color[nxt] == 1:
                return True
            if color[nxt] == 0 and dfs(nxt):
                return True
        color[node] = 2
        return False

    for tid in task_ids:
        if color[tid] == 0 and dfs(tid):
            return True
    return False


def reachable_dependencies(
    task_id: str,
    direct_deps: dict[str, set[str]],
    ancestors_map: dict[str, list[str]],
) -> set[str]:
    """All tasks that must complete before `task_id` can start (transitively)."""
    visited: set[str] = set()
    queue = deque(get_effective_direct_deps(task_id, direct_deps, ancestors_map))
    while queue:
        curr = queue.popleft()
        if curr in visited:
            continue
        visited.add(curr)
        for nxt in get_effective_direct_deps(curr, direct_deps, ancestors_map):
            if nxt not in visited:
                queue.append(nxt)
    return visited


def are_tasks_ordered(
    task_a: str,
    task_b: str,
    direct_deps: dict[str, set[str]],
    ancestors_map: dict[str, list[str]],
    *,
    reachable_for: Callable[[str], set[str]] | None = None,
) -> bool:
    """Return True if task_a transitively depends on task_b or vice versa (cannot overlap in time)."""
    if task_a == task_b:
        return True
    if reachable_for is None:
        reachable_for = partial(reachable_dependencies, direct_deps=direct_deps, ancestors_map=ancestors_map)
    deps_a = reachable_for(task_a)
    if task_b in deps_a:
        return True
    # Also check if task_a depends on any ancestor of task_b
    if any(anc in deps_a for anc in ancestors_map.get(task_b, [])):
        return True
    deps_b = reachable_for(task_b)
    if task_a in deps_b:
        return True
    if any(anc in deps_b for anc in ancestors_map.get(task_a, [])):
        return True
    return False


_GRAPH_CONFLICT_TYPES = {"scope_overlap", "cycle_dependency", "parent_scope_violation"}


def _dependency_layout(
    dependencies: dict[str, set[str]], dependents: dict[str, set[str]]
) -> tuple[dict[str, int], list[str], set[str]]:
    """Use Kahn's algorithm to compute longest-path layers without visiting cycles."""
    remaining = {task_id: len(sources) for task_id, sources in dependencies.items()}
    ready = deque(sorted(task_id for task_id, count in remaining.items() if count == 0))
    layers = dict.fromkeys(dependencies, 0)
    predecessors: dict[str, str] = {}
    while ready:
        source = ready.popleft()
        next_layer = layers[source] + 1
        for target in sorted(dependents[source]):
            if next_layer > layers[target]:
                layers[target] = next_layer
                predecessors[target] = source
            remaining[target] -= 1
            if remaining[target] == 0:
                ready.append(target)

    stalled = {task_id for task_id, count in remaining.items() if count > 0}
    for task_id in stalled:
        layers[task_id] = 0

    end = min(dependencies.keys() - stalled, key=lambda task_id: (-layers[task_id], task_id), default=None)
    critical_path: list[str] = []
    while end is not None:
        critical_path.append(end)
        end = predecessors.get(end)
    critical_path.reverse()
    return layers, critical_path, stalled


def _cyclic_components(
    stalled: set[str], dependencies: dict[str, set[str]], dependents: dict[str, set[str]]
) -> Iterator[set[str]]:
    """Find strongly connected components of the stalled graph using iterative DFS."""
    pending = set(stalled)
    finished: list[str] = []
    for start in sorted(stalled):
        if start not in pending:
            continue
        pending.remove(start)
        stack = [(start, iter(dependents[start]))]
        while stack:
            task_id, successors = stack[-1]
            for target in successors:
                if target in pending:
                    pending.remove(target)
                    stack.append((target, iter(dependents[target])))
                    break
            else:
                stack.pop()
                finished.append(task_id)

    pending = set(stalled)
    for start in reversed(finished):
        if start not in pending:
            continue
        pending.remove(start)
        component = {start}
        queue = [start]
        while queue:
            upstream = dependencies[queue.pop()] & pending
            pending.difference_update(upstream)
            component.update(upstream)
            queue.extend(upstream)
        if len(component) > 1 or start in dependencies[start]:
            yield component


def _overlap_labels(scopes: list[str]) -> Iterator[str]:
    for scope in scopes:
        left, separator, right = scope.partition(" ∩ ")
        yield separator.join(sorted((left, right))) if separator else scope


def _graph_conflicts(
    tasks: dict[str, Task],
    records: list[ConflictRecord],
    direct_deps: dict[str, set[str]],
    children: dict[str, set[str]],
    ancestors: dict[str, list[str]],
) -> dict[tuple[str, str], set[str]]:
    # A single-task conflict uses the same ID twice and contributes a node flag only.
    conflicts: dict[tuple[str, str], set[str]] = defaultdict(set)
    for record in records:
        task_id = record.task_id
        if task_id is None:
            continue
        related_id = record.related_task_id or task_id
        if task_id in tasks and related_id in tasks:
            pair = (min(task_id, related_id), max(task_id, related_id))
            scopes = record.overlapping_scopes or []
            conflicts[pair].update(_overlap_labels(scopes) if record.conflict_type == "scope_overlap" else scopes)

    for task_id, task in tasks.items():
        parent_id = task.parent_id
        if parent_id is not None and parent_id in tasks:
            violations = find_parent_scope_violations(
                task.exclusive_scopes or [], tasks[parent_id].exclusive_scopes or []
            )
            if violations:
                conflicts[(min(task_id, parent_id), max(task_id, parent_id))].update(violations)

    # Preview overlaps before publishing, including drafts when they are visible.
    active_leaves = [
        task for task in tasks.values() if not children.get(task.id) and task.status != "done" and task.exclusive_scopes
    ]
    reachable_for = cache(partial(reachable_dependencies, direct_deps=direct_deps, ancestors_map=ancestors))
    for left, right in combinations(active_leaves, 2):
        overlaps = find_overlapping_scope_pairs(left.exclusive_scopes, right.exclusive_scopes)
        if overlaps and not are_tasks_ordered(left.id, right.id, direct_deps, ancestors, reachable_for=reachable_for):
            conflicts[(left.id, right.id)].update(_overlap_labels(overlaps))
    return conflicts


def build_task_dag(
    tasks: list[Task],
    deps: list[TaskDependency],
    records: list[ConflictRecord],
    claimed_names_by_task: dict[str, str],
    include_drafts: bool,
) -> TaskDagOut:
    direct_deps, children, ancestors = build_dependency_maps(tasks, deps)
    visible = {
        task.id: task for task in sorted(tasks, key=lambda item: item.id) if include_drafts or task.status != "draft"
    }
    dependencies = {task_id: direct_deps.get(task_id, set()) & visible.keys() for task_id in visible}
    dependents: dict[str, set[str]] = {task_id: set() for task_id in visible}
    edges: list[TaskDagEdge] = []
    for target, sources in dependencies.items():
        for source in sorted(sources):
            dependents[source].add(target)
            edges.append(
                TaskDagEdge(
                    id=f"dep:{source}->{target}",
                    source=source,
                    target=target,
                    edge_type="dependency",
                    label="",
                    is_satisfied=visible[source].status == "done",
                )
            )
    dependency_edge_count = len(edges)
    layers, critical_path, stalled = _dependency_layout(dependencies, dependents)

    conflicts = _graph_conflicts(visible, records, direct_deps, children, ancestors)
    if stalled:
        # Keep cyclic links in the output, but ignore them when laying out valid chains.
        layout_dependencies = {target: sources.copy() for target, sources in dependencies.items()}
        layout_dependents = {source: targets.copy() for source, targets in dependents.items()}
        for component in _cyclic_components(stalled, dependencies, dependents):
            for source in component:
                cycle_targets = dependents[source] & component
                layout_dependents[source].difference_update(cycle_targets)
                for target in cycle_targets:
                    layout_dependencies[target].remove(source)
                    conflicts.setdefault((min(source, target), max(source, target)), set())
        layers, critical_path, _ = _dependency_layout(layout_dependencies, layout_dependents)
    conflicted = {task_id for pair in conflicts for task_id in pair}
    critical = set(critical_path)
    lanes: dict[int, int] = defaultdict(int)
    nodes: list[TaskDagNode] = []
    for task_id in sorted(visible, key=lambda item: (layers[item], item)):
        task = visible[task_id]
        parent_id = task.parent_id if task.parent_id in visible else None
        if parent_id is not None:
            edges.append(
                TaskDagEdge(
                    id=f"hierarchy:{parent_id}->{task_id}",
                    source=parent_id,
                    target=task_id,
                    edge_type="hierarchy",
                    label="",
                    is_satisfied=True,
                )
            )
        layer = layers[task_id]
        child_ids = children.get(task_id, set())
        nodes.append(
            TaskDagNode(
                id=task_id,
                parent_id=parent_id,
                title=task.title,
                status=task.status,
                priority=task.priority,
                is_leaf=not child_ids,
                exclusive_scopes=task.exclusive_scopes or [],
                claimed_by_user_id=task.claimed_by_user_id,
                claimed_by_user_name=claimed_names_by_task.get(task_id),
                depends_on_task_ids=sorted(dependencies[task_id]),
                child_ids=sorted(child_ids & visible.keys()),
                layer=layer,
                lane=lanes[layer],
                in_conflict=task_id in conflicted,
                is_critical_path=task_id in critical,
            )
        )
        lanes[layer] += 1

    conflict_edges = [
        TaskDagEdge(
            id=f"conflict:{source}<->{target}",
            source=source,
            target=target,
            edge_type="conflict",
            label=", ".join(sorted(scopes)),
            is_satisfied=False,
        )
        for (source, target), scopes in sorted(conflicts.items())
        if source != target
    ]
    return TaskDagOut(
        nodes=nodes,
        edges=edges + conflict_edges,
        summary=TaskDagSummary(
            total_nodes=len(nodes),
            leaf_nodes=sum(node.is_leaf for node in nodes),
            dependency_edges=dependency_edge_count,
            conflict_edges=len(conflict_edges),
            max_layer=max(layers.values(), default=0),
            has_cycle=bool(stalled),
            critical_path_task_ids=critical_path,
        ),
    )


async def load_task_dag(db: AsyncSession, project_id: str, include_drafts: bool) -> TaskDagOut:
    tasks = (
        await db.execute(
            select(Task, User.display_name)
            .outerjoin(User, User.id == Task.claimed_by_user_id)
            .where(Task.project_id == project_id)
        )
    ).all()
    deps = await db.scalars(select(TaskDependency).where(TaskDependency.project_id == project_id))
    records = await db.scalars(
        select(ConflictRecord).where(
            ConflictRecord.project_id == project_id,
            ConflictRecord.resolution_status == "open",
            ConflictRecord.conflict_type.in_(_GRAPH_CONFLICT_TYPES),
        )
    )
    return build_task_dag(
        [task for task, _ in tasks],
        list(deps),
        list(records),
        {task.id: name for task, name in tasks if name is not None},
        include_drafts,
    )
