from app.domain.conflicts import (
    find_out_of_bounds_scopes,
    find_overlapping_scope_pairs,
    find_parent_scope_violations,
    scope_is_subset,
    scopes_overlap,
)
from app.domain.dag import are_tasks_ordered, build_dependency_maps, has_cycle
from app.models import Task, TaskDependency


def test_scope_glob_overlaps():
    assert scopes_overlap("backend/auth/**", "backend/auth/login.py")
    assert scopes_overlap("backend/**", "backend/auth/**")
    assert not scopes_overlap("backend/auth/**", "backend/billing/**")
    assert not scopes_overlap("src/*.py", "src/*.ts")
    assert scopes_overlap("src/*.py", "src/auth.py")
    assert scopes_overlap("doc:chapter-*", "doc:chapter-3")
    assert not scopes_overlap("doc:chapter-1", "doc:chapter-2")
    assert scopes_overlap("frontend/**/Button.tsx", "frontend/src/components/Button.tsx")
    assert not scopes_overlap("frontend/**/Button.tsx", "backend/app/main.py")


def test_scope_subset_and_out_of_bounds():
    assert scope_is_subset("backend/auth/login.py", "backend/auth/**")
    assert scope_is_subset("backend/auth/**", "backend/**")
    assert not scope_is_subset("backend/billing/pay.py", "backend/auth/**")
    assert not scope_is_subset("backend/**", "backend/auth/**")

    oob = find_out_of_bounds_scopes(
        ["backend/auth/login.py", "backend/shared/config.py"],
        ["backend/auth/**"],
    )
    assert oob == ["backend/shared/config.py"]

    parent_violations = find_parent_scope_violations(
        ["backend/auth/**", "frontend/login/**"],
        ["backend/**"],
    )
    assert parent_violations == ["frontend/login/**"]

    overlaps = find_overlapping_scope_pairs(["src/a/**", "doc:intro"], ["src/a/file.py", "doc:outro"])
    assert len(overlaps) == 1
    assert "src/a/**" in overlaps[0]


def test_dag_cycle_and_inherited_ordering():
    p1 = Task(id="p1", project_id="proj", title="P1", created_by_user_id="u1")
    c1 = Task(id="c1", project_id="proj", parent_id="p1", title="C1", created_by_user_id="u1")
    p2 = Task(id="p2", project_id="proj", title="P2", created_by_user_id="u1")
    c2 = Task(id="c2", project_id="proj", parent_id="p2", title="C2", created_by_user_id="u1")

    deps = [TaskDependency(id="d1", project_id="proj", task_id="p2", depends_on_task_id="p1")]
    assert not has_cycle([p1, c1, p2, c2], deps)
    # Adding p1 -> c2 creates a cycle through parent inheritance!
    assert has_cycle([p1, c1, p2, c2], deps, extra_edges=[("p1", "c2")])

    direct_deps, _, ancestors_map = build_dependency_maps([p1, c1, p2, c2], deps)
    # c2 inherits p2 -> p1, so c2 is ordered after c1 (child of p1)
    assert are_tasks_ordered("c2", "c1", direct_deps, ancestors_map)
    assert are_tasks_ordered("c1", "c2", direct_deps, ancestors_map)
