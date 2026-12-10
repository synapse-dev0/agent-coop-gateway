import re
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr, field_validator, model_validator


# --- Auth ---
class RegisterRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    email: str
    display_name: str
    created_at: datetime
    has_password: bool = True


class OAuthProviderInfo(BaseModel):
    provider: Literal["github", "gitlab"]
    label: str
    configured: bool


class OAuthProvidersResponse(BaseModel):
    providers: list[OAuthProviderInfo]


class OAuthLinkRequest(BaseModel):
    next: str = "/"


class OAuthLinkUrlResponse(BaseModel):
    authorize_url: str


class OAuthExchangeRequest(BaseModel):
    ticket: str = Field(min_length=1, max_length=8192)


class OAuthAccountOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    provider: Literal["github", "gitlab"]
    provider_user_id: str
    provider_username: str
    provider_email: str
    avatar_url: str
    created_at: datetime
    updated_at: datetime


class OAuthAccountsResponse(OAuthProvidersResponse):
    has_password: bool
    accounts: list[OAuthAccountOut]


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


# --- Project ---
class ProjectSettings(BaseModel):
    require_human_task_publish: bool = False
    require_human_acceptance: bool = False
    lease_timeout_minutes: int = Field(default=120, ge=5, le=10080)
    lease_auto_release: bool = False


class GitIntegrationUpsert(BaseModel):
    repo_full_name: str
    default_base_branch: str = Field(default="main", min_length=1, max_length=120)
    is_active: bool = True
    auto_create_submission: bool = True
    rotate_secret: bool = False

    @field_validator("repo_full_name")
    @classmethod
    def validate_repository(cls, value: str) -> str:
        value = value.strip()
        owner, _, repo = value.partition("/")
        if (
            not re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?", owner)
            or "--" in owner
            or not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", repo)
            or repo in {".", ".."}
        ):
            raise ValueError("repo_full_name 必须是合法的 GitHub owner/repo")
        return value


class GitIntegrationOut(BaseModel):
    id: str
    project_id: str
    provider: str
    repo_full_name: str
    default_base_branch: str
    is_active: bool
    auto_create_submission: bool
    webhook_url: str
    webhook_secret_preview: str
    raw_webhook_secret: str | None = None
    github_actions_yaml: str
    last_delivery_at: datetime | None = None
    last_event_summary: str | None = None
    created_at: datetime
    updated_at: datetime

    @field_validator("last_delivery_at", "created_at", "updated_at")
    @classmethod
    def set_utc_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value


class GitWebhookResultOut(BaseModel):
    accepted: bool
    event: str
    matched_task_id: str | None = None
    submission_id: str | None = None
    submission_status: str | None = None
    ci_status: str | None = None
    out_of_bounds_scopes: list[str] = Field(default_factory=list)
    detail: str


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    goal: str = Field(min_length=1)
    success_criteria: str = ""
    constraints: list[str] = Field(default_factory=list)
    settings: ProjectSettings = Field(default_factory=ProjectSettings)


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    goal: str | None = Field(default=None, min_length=1)
    success_criteria: str | None = None
    constraints: list[str] | None = None
    settings: ProjectSettings | None = None


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    description: str
    goal: str
    success_criteria: str
    constraints: list[str]
    settings: dict[str, Any]
    created_by_id: str
    created_at: datetime
    updated_at: datetime
    my_roles: list[str] = Field(default_factory=list)
    my_permissions: list[str] = Field(default_factory=list)


class ProjectProgressStats(BaseModel):
    total_tasks: int
    leaf_tasks: int
    done_tasks: int
    in_progress_tasks: int
    in_review_tasks: int
    ready_tasks: int
    blocked_tasks: int
    draft_tasks: int
    rejected_tasks: int
    open_conflicts: int
    completion_percent: float


class ProjectOverviewOut(BaseModel):
    project: ProjectOut
    stats: ProjectProgressStats
    member_count: int
    active_agent_token_count: int
    contract_count: int


# --- Members & Invitations ---
class MemberOut(BaseModel):
    id: str
    project_id: str
    user_id: str
    email: str
    display_name: str
    roles: list[str]
    custom_permissions: list[str]
    effective_permissions: list[str]
    joined_at: datetime


class MemberRolesUpdate(BaseModel):
    roles: list[str] = Field(min_length=1)
    custom_permissions: list[str] | None = None


class InvitationCreate(BaseModel):
    default_roles: list[str] = Field(default_factory=lambda: ["contributor"])
    max_uses: int | None = Field(default=None, ge=1)
    expires_in_hours: int | None = Field(default=168, ge=1, le=24 * 365)


class InvitationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str
    code: str
    invite_url: str = ""
    default_roles: list[str]
    max_uses: int | None
    use_count: int
    expires_at: datetime | None
    revoked: bool
    created_at: datetime


class InvitationAcceptResponse(BaseModel):
    project_id: str
    project_name: str
    roles: list[str]
    already_member: bool = False


# --- Agent Tokens ---
class AgentTokenCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    agent_type: str = Field(default="custom", max_length=64)
    permission_overrides: list[str] | None = None


class UserAgentTokenCreate(AgentTokenCreate):
    default_project_id: str | None = None


class UserAgentTokenUpdate(BaseModel):
    default_project_id: str | None = None


class AgentTokenOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str | None
    scope_type: Literal["project", "user"] = "project"
    default_project_id: str | None = None
    default_project_name: str | None = None
    user_id: str
    user_display_name: str = ""
    name: str
    agent_type: str
    token_prefix: str
    permission_overrides: list[str] | None
    effective_permissions: list[str] = Field(default_factory=list)
    is_revoked: bool
    last_used_at: datetime | None
    created_at: datetime


class AgentTokenCreatedOut(AgentTokenOut):
    raw_token: str
    mcp_endpoint: str
    mcp_config_snippet: dict[str, Any]
    rest_api_base: str
    codex_toml_snippet: str = ""


# --- Contracts ---
class ContractCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    slug: str = Field(min_length=1, max_length=120)
    summary: str = ""
    content: str = ""


class ContractUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    summary: str | None = None
    content: str | None = None
    status: Literal["active", "deprecated"] | None = None
    change_note: str = ""


class ContractRevisionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    contract_id: str
    version: int
    content: str
    change_note: str
    edited_by_user_id: str
    edited_by_agent_token_id: str | None
    created_at: datetime


class ContractOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str
    title: str
    slug: str
    summary: str
    content: str
    version: int
    status: str
    created_by_id: str
    updated_by_id: str
    created_at: datetime
    updated_at: datetime


# --- Tasks ---
class AcceptanceCriterion(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    type: Literal["automated_evidence", "review_checklist"] = "review_checklist"
    description: str = Field(min_length=1)
    required: bool = True


class TaskCreate(BaseModel):
    parent_id: str | None = None
    title: str = Field(min_length=1, max_length=240)
    description: str = ""
    goal_alignment: str = ""
    priority: Literal["low", "medium", "high", "urgent"] = "medium"
    exclusive_scopes: list[str] = Field(default_factory=list)
    read_scopes: list[str] = Field(default_factory=list)
    acceptance_criteria: list[AcceptanceCriterion] = Field(default_factory=list)
    assignee_user_id: str | None = None
    depends_on_task_ids: list[str] = Field(default_factory=list)


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    description: str | None = None
    goal_alignment: str | None = None
    priority: Literal["low", "medium", "high", "urgent"] | None = None
    exclusive_scopes: list[str] | None = None
    read_scopes: list[str] | None = None
    acceptance_criteria: list[AcceptanceCriterion] | None = None
    assignee_user_id: str | None = None


class TaskDependenciesUpdate(BaseModel):
    depends_on_task_ids: list[str]


class TaskSplitRequest(BaseModel):
    subtasks: list[TaskCreate] = Field(min_length=1)


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str
    parent_id: str | None
    title: str
    description: str
    goal_alignment: str
    status: str
    priority: str
    exclusive_scopes: list[str]
    read_scopes: list[str]
    acceptance_criteria: list[dict[str, Any]]
    assignee_user_id: str | None
    claimed_by_user_id: str | None
    claimed_by_agent_token_id: str | None
    lease_expires_at: datetime | None
    lease_stalled_alerted: bool
    pending_human_publish: bool
    created_by_user_id: str
    created_by_agent_token_id: str | None
    created_at: datetime
    updated_at: datetime
    depends_on_task_ids: list[str] = Field(default_factory=list)
    child_ids: list[str] = Field(default_factory=list)
    is_leaf: bool = True
    is_lease_expired: bool = False


class TaskDagNode(BaseModel):
    id: str
    parent_id: str | None
    title: str
    status: str
    priority: str
    is_leaf: bool
    exclusive_scopes: list[str]
    claimed_by_user_id: str | None
    claimed_by_user_name: str | None
    depends_on_task_ids: list[str]
    child_ids: list[str]
    layer: int
    lane: int
    in_conflict: bool
    is_critical_path: bool


class TaskDagEdge(BaseModel):
    id: str
    source: str
    target: str
    edge_type: Literal["dependency", "hierarchy", "conflict"]
    label: str
    is_satisfied: bool


class TaskDagSummary(BaseModel):
    total_nodes: int
    leaf_nodes: int
    dependency_edges: int
    conflict_edges: int
    max_layer: int
    has_cycle: bool
    critical_path_task_ids: list[str]


class TaskDagOut(BaseModel):
    nodes: list[TaskDagNode]
    edges: list[TaskDagEdge]
    summary: TaskDagSummary


class ConflictDetail(BaseModel):
    conflict_type: str
    task_id: str
    related_task_id: str | None = None
    related_task_title: str | None = None
    overlapping_scopes: list[str] = Field(default_factory=list)
    message: str


class ConflictCheckResult(BaseModel):
    has_conflicts: bool
    conflicts: list[ConflictDetail] = Field(default_factory=list)


class LeaseRenewRequest(BaseModel):
    extend_minutes: int | None = Field(default=None, ge=5, le=10080)


class ReleaseLeaseRequest(BaseModel):
    reason: str = ""


# --- Task Comments ---
TaskCommentType = Literal["discussion", "blocker", "contract_change_request"]


class TaskCommentCreate(BaseModel):
    content: str = Field(min_length=1)
    comment_type: TaskCommentType

    @field_validator("content")
    @classmethod
    def validate_content(cls, content: str) -> str:
        if not content.strip():
            raise ValueError("留言正文不能为空")
        if "\0" in content:
            raise ValueError("留言正文不能包含空字符")
        return content


class TaskCommentUpdate(BaseModel):
    resolved: bool = Field(strict=True)


class TaskCommentOut(BaseModel):
    id: str
    project_id: str
    task_id: str
    author_user_id: str
    author_user_name: str
    author_agent_token_id: str | None
    author_agent_name: str | None
    comment_type: TaskCommentType
    content: str
    resolved: bool
    created_at: datetime


# --- Submissions & Reviews ---
class EvidenceItem(BaseModel):
    criteria_id: str
    note: str = ""
    artifact_url: str | None = None


class AttachmentMeta(BaseModel):
    filename: str
    url: str
    size_bytes: int = 0


VerificationSource = Literal["self_reported", "cli_verified", "ci_verified"]
MAX_TEST_OUTPUT_TAIL_LENGTH = 4000


class VerificationMetadata(BaseModel):
    model_config = ConfigDict(extra="allow")

    cli_version: str | None = None
    base_ref: str | None = None
    git_branch: str | None = None
    git_commit_sha: str | None = None
    diff_files_count: int | None = None
    diff_stat: str | None = None
    test_command: str | None = None
    test_exit_code: int | None = None
    test_passed: bool | None = None
    test_output_tail: str | None = None
    verified_at: str | None = None
    ci_provider: str | None = None
    pr_number: int | None = None
    pr_title: str | None = None
    pr_state: str | None = None
    ci_status: Literal["passed", "failed", "pending"] | None = None
    ci_run_url: str | None = None
    workflow_name: str | None = None
    repo_full_name: str | None = None

    @field_validator("test_output_tail")
    @classmethod
    def truncate_test_output(cls, value: str | None) -> str | None:
        return value[-MAX_TEST_OUTPUT_TAIL_LENGTH:] if value is not None else None


class SubmissionCreate(BaseModel):
    summary: str = Field(min_length=1)
    deliverable_markdown: str = ""
    git_repo_url: str | None = None
    git_branch: str | None = None
    git_commit_sha: str | None = None
    pr_url: str | None = None
    attachments: list[AttachmentMeta] = Field(default_factory=list)
    changed_scopes: list[str] = Field(default_factory=list)
    evidence_items: list[EvidenceItem] = Field(default_factory=list)
    verification_source: VerificationSource = "self_reported"
    verification_metadata: VerificationMetadata | None = None

    @model_validator(mode="after")
    def require_verification_metadata(self) -> "SubmissionCreate":
        if self.verification_source in ("cli_verified", "ci_verified") and (
            self.verification_metadata is None or not self.verification_metadata.model_dump(exclude_none=True)
        ):
            raise ValueError(f"{self.verification_source} 提交必须附带 verification_metadata")
        return self


class SubmissionWaiveRequest(BaseModel):
    reason: str = Field(min_length=1)


class SubmissionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str
    task_id: str
    submitted_by_user_id: str
    submitted_by_agent_token_id: str | None
    summary: str
    deliverable_markdown: str
    git_repo_url: str | None
    git_branch: str | None
    git_commit_sha: str | None
    pr_url: str | None
    attachments: list[dict[str, Any]]
    changed_scopes: list[str]
    out_of_bounds_scopes: list[str]
    waived_by_user_id: str | None
    waiver_reason: str | None
    waived_at: datetime | None
    evidence_items: list[dict[str, Any]]
    verification_source: VerificationSource = "self_reported"
    verification_metadata: dict[str, Any] | None = None
    status: str
    created_at: datetime


class ChecklistResultItem(BaseModel):
    criteria_id: str
    passed: bool
    note: str = ""


class ReviewCreate(BaseModel):
    submission_id: str | None = None
    decision: Literal["approve", "reject"]
    comment: str = ""
    checklist_results: list[ChecklistResultItem] = Field(default_factory=list)


class ReviewOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str
    task_id: str
    submission_id: str
    reviewer_user_id: str
    reviewer_agent_token_id: str | None
    decision: str
    comment: str
    checklist_results: list[dict[str, Any]]
    created_at: datetime


class ConflictRecordOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str
    conflict_type: str
    task_id: str | None
    related_task_id: str | None
    overlapping_scopes: list[str]
    message: str
    resolution_status: str
    resolved_by_user_id: str | None
    resolution_note: str | None
    created_at: datetime
    resolved_at: datetime | None


# --- Webhooks & Audit ---
class WebhookCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    target_url: str = Field(min_length=8, max_length=500)
    secret: str | None = None
    events: list[str] = Field(default_factory=lambda: ["*"])


class WebhookOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str
    name: str
    target_url: str
    events: list[str]
    is_active: bool
    created_by_id: str
    created_at: datetime


class WebhookDeliveryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    subscription_id: str
    project_id: str
    event_type: str
    payload: dict[str, Any]
    status_code: int | None
    success: bool
    error_message: str | None
    created_at: datetime


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str
    actor_user_id: str | None
    actor_user_name: str = ""
    actor_agent_token_id: str | None
    actor_agent_name: str | None
    action: str
    resource_type: str
    resource_id: str | None
    details: dict[str, Any]
    created_at: datetime


# --- Notification inbox and project retrospective ---
NotificationSeverity = Literal["info", "warning", "error", "success"]
NotificationTargetTab = Literal["overview", "tasks", "contracts", "reviews", "team"]


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    user_id: str
    project_id: str
    project_name: str = ""
    task_id: str | None = None
    event_type: str
    severity: str
    title: str
    message: str
    target_tab: str
    payload: dict[str, Any]
    is_read: bool
    created_at: datetime
    read_at: datetime | None = None


class NotificationListOut(BaseModel):
    unread_count: int
    items: list[NotificationOut]


class NotificationReadAllOut(BaseModel):
    marked_count: int


class ProjectReportStats(BaseModel):
    total_tasks: int
    leaf_tasks: int
    done_tasks: int
    in_review_tasks: int
    in_progress_tasks: int
    blocked_tasks: int
    completion_percent: float
    total_submissions: int
    cli_verified_submissions: int
    ci_verified_submissions: int
    self_reported_submissions: int
    total_conflicts: int
    open_conflicts: int
    waived_conflicts: int
    total_comments: int
    unresolved_blockers: int


class ProjectReportContributor(BaseModel):
    user_id: str
    display_name: str
    agent_names: list[str]
    tasks_completed: int
    submissions_count: int
    reviews_count: int


class ProjectReportOut(BaseModel):
    project_id: str
    project_name: str
    lang: Literal["zh", "en"]
    generated_at: datetime
    filename: str
    summary_stats: ProjectReportStats
    contributors: list[ProjectReportContributor]
    markdown: str


# --- Optional semantic auditor ---
AuditorProvider = Literal["heuristic", "openai_compatible"]
AuditTargetType = Literal["task_alignment", "submission_review"]


class AuditorConfigUpsert(BaseModel):
    enabled: bool = False
    provider: AuditorProvider = "heuristic"
    base_url: str = Field(default="https://api.openai.com/v1", max_length=512)
    model: str = Field(default="gpt-4o-mini", min_length=1, max_length=128)
    api_key: SecretStr | None = Field(default=None, repr=False)
    clear_api_key: bool = False
    timeout_seconds: int = Field(default=20, ge=3, le=120)
    auto_audit_task_publish: bool = False
    auto_audit_submissions: bool = True

    @field_validator("base_url")
    @classmethod
    def validate_base_url(cls, value: str) -> str:
        from urllib.parse import urlsplit

        value = value.strip().rstrip("/")
        url = urlsplit(value)
        if (
            url.scheme not in {"http", "https"} or not url.hostname
            or url.username is not None or url.password is not None or url.query or url.fragment
            or any(char.isspace() or ord(char) < 32 for char in value)
        ):
            raise ValueError("base_url must be an HTTP(S) URL without credentials, query or fragment")
        return value


class AuditorConfigOut(BaseModel):
    project_id: str
    enabled: bool = False
    provider: AuditorProvider = "heuristic"
    base_url: str = "https://api.openai.com/v1"
    model: str = "gpt-4o-mini"
    has_api_key: bool = False
    api_key_hint: str | None = None
    timeout_seconds: int = 20
    auto_audit_task_publish: bool = False
    auto_audit_submissions: bool = True
    updated_at: datetime | None = None


class AuditorLanguageRequest(BaseModel):
    lang: Literal["zh", "en"] = "zh"


class AuditorTestResultOut(BaseModel):
    ok: bool
    provider: AuditorProvider
    model: str
    latency_ms: int
    message: str


class AuditorCriterionCheck(BaseModel):
    criterion: str
    status: Literal["met", "unclear", "missing"]
    note: str


class AuditorAssessment(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True)
    status: Literal["passed", "warning", "error"]
    score: int | None = Field(ge=0, le=100)
    summary: str
    warnings: list[str]
    suggestions: list[str]
    criteria_checks: list[AuditorCriterionCheck]


class SemanticAuditRunOut(AuditorAssessment):
    model_config = ConfigDict(from_attributes=True)
    id: str
    project_id: str
    target_type: AuditTargetType
    target_id: str
    provider: AuditorProvider
    model: str
    triggered_by_user_id: str | None
    triggered_by_agent_name: str | None
    latency_ms: int
    created_at: datetime

    @field_validator("created_at")
    @classmethod
    def set_utc_timezone(cls, value: datetime) -> datetime:
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value


# --- Production runtime status ---
class SystemDatabaseOut(BaseModel):
    dialect: str
    connected: bool
    alembic_revision: str | None


class SystemPubSubOut(BaseModel):
    mode: Literal["memory", "redis"]
    connected: bool
    instance_id: str


class SystemRateLimitOut(BaseModel):
    enabled: bool
    backend: Literal["memory", "redis"]
    default_rpm: int
    auth_rpm: int
    webhook_rpm: int


class SystemOAuthOut(BaseModel):
    github_configured: bool
    gitlab_configured: bool


class SystemSecurityOut(BaseModel):
    demo_enabled: bool
    using_default_jwt_secret: bool
    trust_proxy_headers: bool
    warnings: list[Literal["default_jwt_secret", "demo_enabled", "redis_disconnected", "rate_limit_disabled"]]


class SystemStatusOut(BaseModel):
    version: str
    service: str
    database: SystemDatabaseOut
    pubsub: SystemPubSubOut
    rate_limit: SystemRateLimitOut
    oauth: SystemOAuthOut
    security: SystemSecurityOut
