export interface User {
  id: string;
  email: string;
  display_name: string;
  has_password?: boolean;
  created_at: string;
}

export interface ProjectSettings {
  require_human_task_publish: boolean;
  require_human_acceptance: boolean;
  lease_timeout_minutes: number;
  lease_auto_release: boolean;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  goal: string;
  success_criteria: string;
  constraints: string[];
  settings: ProjectSettings;
  created_by_id: string;
  created_at: string;
  updated_at: string;
  my_roles: string[];
  my_permissions: string[];
}

export interface ProjectOverview {
  project: Project;
  stats: {
    total_tasks: number;
    leaf_tasks: number;
    done_tasks: number;
    in_progress_tasks: number;
    in_review_tasks: number;
    ready_tasks: number;
    blocked_tasks: number;
    draft_tasks: number;
    rejected_tasks: number;
    open_conflicts: number;
    completion_percent: number;
  };
  member_count: number;
  active_agent_token_count: number;
  contract_count: number;
}

export interface Member {
  id: string;
  project_id: string;
  user_id: string;
  email: string;
  display_name: string;
  roles: string[];
  custom_permissions: string[];
  effective_permissions: string[];
  joined_at: string;
}

export interface Invitation {
  id: string;
  project_id: string;
  code: string;
  invite_url: string;
  default_roles: string[];
  max_uses: number | null;
  use_count: number;
  expires_at: string | null;
  revoked: boolean;
  created_at: string;
}

export interface AgentToken {
  id: string;
  project_id: string | null;
  scope_type?: "project" | "user";
  default_project_id?: string | null;
  default_project_name?: string | null;
  user_id: string;
  user_display_name: string;
  name: string;
  agent_type: string;
  token_prefix: string;
  permission_overrides: string[] | null;
  effective_permissions: string[];
  is_revoked: boolean;
  last_used_at: string | null;
  created_at: string;
}

export interface AgentTokenCreated extends AgentToken {
  raw_token: string;
  mcp_endpoint: string;
  mcp_config_snippet: Record<string, unknown>;
  codex_toml_snippet?: string;
  rest_api_base: string;
}

export interface Contract {
  id: string;
  project_id: string;
  title: string;
  slug: string;
  summary: string;
  content: string;
  version: number;
  status: string;
  created_by_id: string;
  updated_by_id: string;
  created_at: string;
  updated_at: string;
}

export interface AcceptanceCriterion {
  id: string;
  type: "automated_evidence" | "review_checklist";
  description: string;
  required: boolean;
}

export interface TaskItem {
  id: string;
  project_id: string;
  parent_id: string | null;
  title: string;
  description: string;
  goal_alignment: string;
  status: "draft" | "blocked" | "ready" | "in_progress" | "in_review" | "done" | "rejected";
  priority: "low" | "medium" | "high" | "urgent";
  exclusive_scopes: string[];
  read_scopes: string[];
  acceptance_criteria: AcceptanceCriterion[];
  assignee_user_id: string | null;
  claimed_by_user_id: string | null;
  claimed_by_agent_token_id: string | null;
  lease_expires_at: string | null;
  lease_stalled_alerted: boolean;
  pending_human_publish: boolean;
  created_by_user_id: string;
  created_by_agent_token_id: string | null;
  created_at: string;
  updated_at: string;
  depends_on_task_ids: string[];
  child_ids: string[];
  is_leaf: boolean;
  is_lease_expired: boolean;
}

export interface ConflictDetail {
  conflict_type: string;
  task_id: string;
  related_task_id?: string | null;
  related_task_title?: string | null;
  overlapping_scopes: string[];
  message: string;
}

export interface ConflictCheckResult {
  has_conflicts: boolean;
  conflicts: ConflictDetail[];
}

export interface ConflictRecord {
  id: string;
  project_id: string;
  conflict_type: string;
  task_id: string | null;
  related_task_id: string | null;
  overlapping_scopes: string[];
  message: string;
  resolution_status: string;
  resolved_by_user_id: string | null;
  resolution_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

export type VerificationSource = "self_reported" | "cli_verified" | "ci_verified";

export type CiStatus = "passed" | "failed" | "pending";

export interface VerificationMetadata {
  cli_version?: string | null;
  base_ref?: string | null;
  git_branch?: string | null;
  git_commit_sha?: string | null;
  diff_files_count?: number | null;
  diff_stat?: string | null;
  test_command?: string | null;
  test_exit_code?: number | null;
  test_passed?: boolean | null;
  test_output_tail?: string | null;
  verified_at?: string | null;
  ci_provider?: string | null;
  pr_number?: number | null;
  pr_title?: string | null;
  pr_state?: string | null;
  ci_status?: CiStatus | null;
  ci_run_url?: string | null;
  workflow_name?: string | null;
  repo_full_name?: string | null;
  [key: string]: unknown;
}

export interface Submission {
  id: string;
  project_id: string;
  task_id: string;
  submitted_by_user_id: string;
  submitted_by_agent_token_id: string | null;
  summary: string;
  deliverable_markdown: string;
  git_repo_url: string | null;
  git_branch: string | null;
  git_commit_sha: string | null;
  pr_url: string | null;
  attachments: { filename: string; url: string; size_bytes: number }[];
  changed_scopes: string[];
  out_of_bounds_scopes: string[];
  waived_by_user_id: string | null;
  waiver_reason: string | null;
  waived_at: string | null;
  evidence_items: { criteria_id: string; note: string; artifact_url?: string | null }[];
  verification_source?: VerificationSource;
  verification_metadata?: VerificationMetadata | null;
  status: string;
  created_at: string;
}

export interface WebhookItem {
  id: string;
  project_id: string;
  name: string;
  target_url: string;
  events: string[];
  is_active: boolean;
  created_at: string;
}

export interface GitIntegration {
  id: string;
  project_id: string;
  provider: string;
  repo_full_name: string;
  default_base_branch: string;
  is_active: boolean;
  auto_create_submission: boolean;
  webhook_url: string;
  webhook_secret_preview: string;
  raw_webhook_secret?: string | null;
  github_actions_yaml: string;
  last_delivery_at: string | null;
  last_event_summary: string | null;
  created_at: string;
  updated_at: string;
}

export interface GitIntegrationUpsertPayload {
  repo_full_name: string;
  default_base_branch: string;
  is_active: boolean;
  auto_create_submission: boolean;
  rotate_secret?: boolean;
}

export interface AuditLogItem {
  id: string;
  project_id: string;
  actor_user_id: string | null;
  actor_user_name: string;
  actor_agent_token_id: string | null;
  actor_agent_name: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export type TaskCommentType = "discussion" | "blocker" | "contract_change_request";

export interface TaskComment {
  id: string;
  project_id: string;
  task_id: string;
  author_user_id: string;
  author_user_name: string;
  author_agent_token_id: string | null;
  author_agent_name: string | null;
  comment_type: TaskCommentType;
  content: string;
  resolved: boolean;
  created_at: string;
}

export const COMMENT_TYPE_META: Record<
  TaskCommentType,
  { label: string; color: string; activeColor: string; hint: string }
> = {
  discussion: {
    label: "普通讨论",
    color: "bg-sky-50 text-sky-700 border-sky-200",
    activeColor: "bg-sky-600 text-white border-sky-600",
    hint: "记录上下文说明、实现细节同步或上下游交接留言",
  },
  blocker: {
    label: "阻塞求助",
    color: "bg-rose-50 text-rose-700 border-rose-200",
    activeColor: "bg-rose-600 text-white border-rose-600",
    hint: "标记当前任务遇到的依赖缺失、环境异常或阻塞问题，请求协助",
  },
  contract_change_request: {
    label: "契约变更请求",
    color: "bg-amber-50 text-amber-800 border-amber-200",
    activeColor: "bg-amber-600 text-white border-amber-600",
    hint: "提议修改锁定中的公共接口图纸、字段定义或事件约定，由 PM 评估",
  },
};

export const ROLE_LABELS: Record<string, string> = {
  owner: "创建者 (Owner)",
  pm: "项目经理 (PM)",
  contributor: "参与方 (Contributor)",
  reviewer: "验收方 (Reviewer)",
};

export const STATUS_META: Record<string, { label: string; color: string }> = {
  draft: { label: "草稿", color: "bg-zinc-100 text-zinc-700 border-zinc-200" },
  blocked: { label: "等待前置", color: "bg-amber-50 text-amber-800 border-amber-200/80" },
  ready: { label: "可认领", color: "bg-sky-50 text-sky-700 border-sky-200/80" },
  in_progress: { label: "进行中", color: "bg-blue-50 text-blue-700 border-blue-200/80" },
  in_review: { label: "待验收", color: "bg-amber-50 text-amber-800 border-amber-200/80" },
  done: { label: "已完成", color: "bg-emerald-50 text-emerald-700 border-emerald-200/80" },
  rejected: { label: "被打回", color: "bg-rose-50 text-rose-700 border-rose-200/80" },
};

export type TaskDagEdgeType = "dependency" | "hierarchy" | "conflict";

export interface TaskDagNode {
  id: string;
  parent_id: string | null;
  title: string;
  status: TaskItem["status"];
  priority: string;
  is_leaf: boolean;
  exclusive_scopes: string[];
  claimed_by_user_id: string | null;
  claimed_by_user_name: string | null;
  depends_on_task_ids: string[];
  child_ids: string[];
  layer: number;
  lane: number;
  in_conflict: boolean;
  is_critical_path: boolean;
}

export interface TaskDagEdge {
  id: string;
  source: string;
  target: string;
  edge_type: TaskDagEdgeType;
  label: string;
  is_satisfied: boolean;
}

export interface TaskDagSummary {
  total_nodes: number;
  leaf_nodes: number;
  dependency_edges: number;
  conflict_edges: number;
  max_layer: number;
  has_cycle: boolean;
  critical_path_task_ids: string[];
}

export interface TaskDagOut {
  nodes: TaskDagNode[];
  edges: TaskDagEdge[];
  summary: TaskDagSummary;
}

export type NotificationSeverity = "info" | "warning" | "error" | "success";

export type NotificationTargetTab = "overview" | "tasks" | "contracts" | "reviews" | "team";

export interface NotificationItem {
  id: string;
  user_id: string;
  project_id: string;
  project_name: string;
  task_id: string | null;
  event_type: string;
  severity: NotificationSeverity | string;
  title: string;
  message: string;
  target_tab: NotificationTargetTab | string;
  payload: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
  read_at: string | null;
}

export interface NotificationListResponse {
  unread_count: number;
  items: NotificationItem[];
}

export interface NotificationReadAllResponse {
  marked_count: number;
}

export interface ProjectReportStats {
  total_tasks: number;
  leaf_tasks: number;
  done_tasks: number;
  in_review_tasks: number;
  in_progress_tasks: number;
  blocked_tasks: number;
  completion_percent: number;
  total_submissions: number;
  cli_verified_submissions: number;
  ci_verified_submissions: number;
  self_reported_submissions: number;
  total_conflicts: number;
  open_conflicts: number;
  waived_conflicts: number;
  total_comments: number;
  unresolved_blockers: number;
}

export interface ProjectReportContributor {
  user_id: string;
  display_name: string;
  agent_names: string[];
  tasks_completed: number;
  submissions_count: number;
  reviews_count: number;
}

export interface ProjectReportResponse {
  project_id: string;
  project_name: string;
  lang: "zh" | "en";
  generated_at: string;
  filename: string;
  summary_stats: ProjectReportStats;
  contributors: ProjectReportContributor[];
  markdown: string;
}

export type AuditorProvider = "heuristic" | "openai_compatible";

export type AuditTargetType = "task_alignment" | "submission_review";

export type AuditRunStatus = "passed" | "warning" | "error";

export type AuditCriterionStatus = "met" | "unclear" | "missing";

export interface AuditorConfig {
  project_id: string;
  enabled: boolean;
  provider: AuditorProvider;
  base_url: string;
  model: string;
  has_api_key: boolean;
  api_key_hint: string | null;
  timeout_seconds: number;
  auto_audit_task_publish: boolean;
  auto_audit_submissions: boolean;
  updated_at: string | null;
}

export interface AuditorConfigUpsert {
  enabled: boolean;
  provider: AuditorProvider;
  base_url: string;
  model: string;
  api_key?: string | null;
  clear_api_key?: boolean;
  timeout_seconds: number;
  auto_audit_task_publish: boolean;
  auto_audit_submissions: boolean;
}

export interface AuditorTestResult {
  ok: boolean;
  provider: string;
  model: string;
  latency_ms: number;
  message: string;
}

export interface AuditorCriterionCheck {
  criterion: string;
  status: AuditCriterionStatus;
  note: string;
}

export interface SemanticAuditRun {
  id: string;
  project_id: string;
  target_type: AuditTargetType;
  target_id: string;
  provider: string;
  model: string;
  status: AuditRunStatus;
  score: number | null;
  summary: string;
  warnings: string[];
  suggestions: string[];
  criteria_checks: AuditorCriterionCheck[];
  triggered_by_user_id: string | null;
  triggered_by_agent_name: string | null;
  latency_ms: number;
  created_at: string;
}

export type OAuthProviderName = "github" | "gitlab";

export interface OAuthProviderInfo {
  provider: OAuthProviderName;
  label: string;
  configured: boolean;
}

export interface OAuthProvidersResponse {
  providers: OAuthProviderInfo[];
}

export interface OAuthAccount {
  id: string;
  provider: OAuthProviderName;
  provider_user_id: string;
  provider_username: string;
  provider_email: string;
  avatar_url: string;
  created_at: string;
  updated_at: string;
}

export interface OAuthAccountsResponse {
  has_password: boolean;
  providers: OAuthProviderInfo[];
  accounts: OAuthAccount[];
}

export interface OAuthLinkUrlResponse {
  authorize_url: string;
}

export type SystemSecurityWarningCode =
  | "default_jwt_secret"
  | "demo_enabled"
  | "redis_disconnected"
  | "rate_limit_disabled"
  | (string & {});

export interface SystemDatabaseStatus {
  dialect: string;
  connected: boolean;
  alembic_revision: string | null;
}

export interface SystemPubSubStatus {
  mode: "memory" | "redis" | string;
  connected: boolean;
  instance_id: string;
}

export interface SystemRateLimitStatus {
  enabled: boolean;
  backend: "memory" | "redis" | string;
  default_rpm: number;
  auth_rpm: number;
  webhook_rpm: number;
}

export interface SystemOAuthStatus {
  github_configured: boolean;
  gitlab_configured: boolean;
}

export interface SystemSecurityStatus {
  demo_enabled: boolean;
  using_default_jwt_secret: boolean;
  trust_proxy_headers: boolean;
  warnings: SystemSecurityWarningCode[];
}

export interface SystemStatusResponse {
  version: string;
  service: string;
  database: SystemDatabaseStatus;
  pubsub: SystemPubSubStatus;
  rate_limit: SystemRateLimitStatus;
  oauth: SystemOAuthStatus;
  security: SystemSecurityStatus;
}

export type RateLimitBucket = "auth" | "webhook" | "api" | string;

export interface RateLimitedEventDetail {
  retryAfterSeconds?: number;
  bucket?: RateLimitBucket;
}
