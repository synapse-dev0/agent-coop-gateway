"""Optional LLM Auditor plugin hook.

By design, agent-coop-gateway runs as a deterministic control plane with zero
mandatory LLM dependency. Teams that later want semantic conflict detection or
goal-alignment review can register an implementation of `SemanticAuditor`.
"""

from dataclasses import dataclass, field
from typing import Protocol


@dataclass
class SemanticAuditResult:
    passed: bool = True
    warnings: list[str] = field(default_factory=list)
    suggestions: list[str] = field(default_factory=list)


class SemanticAuditor(Protocol):
    async def audit_task_alignment(
        self, project_goal: str, task_title: str, task_description: str, goal_alignment: str
    ) -> SemanticAuditResult: ...

    async def audit_submission(
        self, task_title: str, acceptance_criteria: list[dict], submission_summary: str
    ) -> SemanticAuditResult: ...


class NoOpSemanticAuditor:
    async def audit_task_alignment(
        self, project_goal: str, task_title: str, task_description: str, goal_alignment: str
    ) -> SemanticAuditResult:
        return SemanticAuditResult(passed=True)

    async def audit_submission(
        self, task_title: str, acceptance_criteria: list[dict], submission_summary: str
    ) -> SemanticAuditResult:
        return SemanticAuditResult(passed=True)


active_auditor: SemanticAuditor = NoOpSemanticAuditor()
