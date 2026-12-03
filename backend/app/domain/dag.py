from collections import defaultdict, deque

from app.models import Task, TaskDependency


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
) -> bool:
    """Return True if task_a transitively depends on task_b or vice versa (cannot overlap in time)."""
    if task_a == task_b:
        return True
    deps_a = reachable_dependencies(task_a, direct_deps, ancestors_map)
    if task_b in deps_a:
        return True
    # Also check if task_a depends on any ancestor of task_b
    if any(anc in deps_a for anc in ancestors_map.get(task_b, [])):
        return True
    deps_b = reachable_dependencies(task_b, direct_deps, ancestors_map)
    if task_a in deps_b:
        return True
    if any(anc in deps_b for anc in ancestors_map.get(task_a, [])):
        return True
    return False
