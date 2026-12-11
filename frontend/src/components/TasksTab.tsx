"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Lightbulb,
  Link2,
  ListTree,
  Loader2,
  Lock,
  MessageSquare,
  Network,
  Play,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Split,
  Target,
  Unlock,
  Upload,
  XCircle,
} from "lucide-react";

import TaskCommentsDrawer from "@/components/TaskCommentsDrawer";
import TaskDagCanvas from "@/components/TaskDagCanvas";
import { ApiError, apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  AcceptanceCriterion,
  AuditRunStatus,
  AuditorConfig,
  ConflictCheckResult,
  ConflictDetail,
  Member,
  Project,
  SemanticAuditRun,
  TaskItem,
} from "@/lib/types";

interface Props {
  project: Project;
  tasks: TaskItem[];
  members: Member[];
  onRefresh: () => Promise<void>;
  refreshTick?: number;
}

type StatusFilter = "all" | TaskItem["status"];

const FILTER_STATUSES: TaskItem["status"][] = [
  "ready",
  "in_progress",
  "in_review",
  "blocked",
  "draft",
  "done",
];

export default function TasksTab({ project, tasks, members, onRefresh, refreshTick = 0 }: Props) {
  const { locale, t, formatDateTime, getStatusMeta, formatConflictMessage } = useI18n();

  const canDraft = project.my_permissions.includes("task:draft") || project.my_permissions.includes("task:manage");
  const canManage = project.my_permissions.includes("task:manage");
  const canPublish = project.my_permissions.includes("task:publish");
  const canClaim = project.my_permissions.includes("task:claim");
  const canSubmit = project.my_permissions.includes("task:submit");
  const canRelease = project.my_permissions.includes("task:release_lease");
  const canReadTask = project.my_permissions.includes("task:read");

  const memberMap = useMemo(() => new Map(members.map((m) => [m.user_id, m.display_name])), [members]);
  const taskMap = useMemo(() => new Map(tasks.map((tItem) => [tItem.id, tItem])), [tasks]);

  const [conflictBanner, setConflictBanner] = useState<ConflictDetail[]>([]);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [viewMode, setViewMode] = useState<"tree" | "dag">("tree");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  // Create / Subtask Modal state
  const [createModalParent, setCreateModalParent] = useState<TaskItem | null | "root">(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [goalAlignment, setGoalAlignment] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [scopesText, setScopesText] = useState("");
  const [readScopesText, setReadScopesText] = useState("");
  const [criteriaText, setCriteriaText] = useState(() => t("tasks.defaultCriteriaCreate"));
  const [selectedDepIds, setSelectedDepIds] = useState<string[]>([]);

  // Dependency Edit Modal
  const [depEditTask, setDepEditTask] = useState<TaskItem | null>(null);
  const [depEditIds, setDepEditIds] = useState<string[]>([]);

  // Submit Deliverable Modal
  const [submitTask, setSubmitTask] = useState<TaskItem | null>(null);
  const [subSummary, setSubSummary] = useState("");
  const [subMarkdown, setSubMarkdown] = useState("");
  const [subBranch, setSubBranch] = useState("");
  const [subPrUrl, setSubPrUrl] = useState("");
  const [subChangedScopes, setSubChangedScopes] = useState("");
  const [subAttachments, setSubAttachments] = useState<{ filename: string; url: string; size_bytes: number }[]>([]);

  // Task Comments Drawer
  const [discussionTaskId, setDiscussionTaskId] = useState<string | null>(null);
  const discussionTask = discussionTaskId ? taskMap.get(discussionTaskId) ?? null : null;

  // Semantic Auditor state
  const [auditorConfig, setAuditorConfig] = useState<AuditorConfig | null>(null);
  const [latestAudits, setLatestAudits] = useState<Record<string, SemanticAuditRun>>({});
  const [auditingTaskId, setAuditingTaskId] = useState<string | null>(null);
  const [expandedAuditIds, setExpandedAuditIds] = useState<Record<string, boolean>>({});

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: tasks.length };
    for (const s of FILTER_STATUSES) counts[s] = 0;
    for (const tItem of tasks) {
      counts[tItem.status] = (counts[tItem.status] || 0) + 1;
    }
    return counts;
  }, [tasks]);

  const filteredFlatTasks = useMemo(() => {
    if (statusFilter === "all") return [];
    return tasks.filter((tItem) => tItem.status === statusFilter);
  }, [tasks, statusFilter]);

  const loadSemanticAudits = useCallback(async () => {
    try {
      const [cfg, runs] = await Promise.all([
        apiFetch<AuditorConfig>(`/api/v1/projects/${project.id}/auditor/config`),
        apiFetch<SemanticAuditRun[]>(
          `/api/v1/projects/${project.id}/auditor/runs?target_type=task_alignment&limit=200`
        ),
      ]);
      setAuditorConfig(cfg);
      const map: Record<string, SemanticAuditRun> = {};
      for (const run of runs) {
        if (!map[run.target_id]) {
          map[run.target_id] = run;
        }
      }
      setLatestAudits(map);
    } catch {
      // Fail-open: never block task tree rendering when auditor data is unavailable
    }
  }, [project.id]);

  useEffect(() => {
    void loadSemanticAudits();
  }, [loadSemanticAudits, refreshTick]);

  async function handleRunTaskAudit(task: TaskItem) {
    setFeedback(null);
    setAuditingTaskId(task.id);
    try {
      const run = await apiFetch<SemanticAuditRun>(
        `/api/v1/projects/${project.id}/tasks/${task.id}/semantic-audit`,
        {
          method: "POST",
          body: JSON.stringify({ lang: locale }),
        }
      );
      setLatestAudits((prev) => ({ ...prev, [task.id]: run }));
      setExpandedAuditIds((prev) => ({ ...prev, [task.id]: true }));
      setFeedback({ type: "ok", msg: t("auditor.taskAuditOk", { title: task.title }) });
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("auditor.taskAuditFailed"),
      });
    } finally {
      setAuditingTaskId((prev) => (prev === task.id ? null : prev));
    }
  }

  function toggleAuditExpand(taskId: string) {
    setExpandedAuditIds((prev) => ({ ...prev, [taskId]: !prev[taskId] }));
  }

  function getAuditBadgeStyle(status: AuditRunStatus): { badgeClass: string; label: string } {
    if (status === "passed") {
      return {
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100",
        label: t("auditor.statusPassed"),
      };
    }
    if (status === "warning") {
      return {
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100",
        label: t("auditor.statusWarning"),
      };
    }
    return {
      badgeClass: "bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100",
      label: t("auditor.statusError"),
    };
  }

  function openCreateModal(parent: TaskItem | null) {
    setCreateModalParent(parent ?? "root");
    setTitle("");
    setDescription("");
    setGoalAlignment(parent ? t("tasks.defaultGoalAlignment", { title: parent.title }) : "");
    setPriority("medium");
    setScopesText(parent ? parent.exclusive_scopes.join(", ") : "");
    setReadScopesText("");
    setCriteriaText(t("tasks.defaultCriteriaOpen"));
    setSelectedDepIds([]);
    setFeedback(null);
  }

  function openDepEditModal(task: TaskItem) {
    setDepEditTask(task);
    setDepEditIds(task.depends_on_task_ids);
  }

  function openSubmitModal(task: TaskItem) {
    setSubmitTask(task);
    setSubSummary("");
    setSubMarkdown("");
    setSubBranch("");
    setSubPrUrl("");
    setSubChangedScopes(task.exclusive_scopes.join(", "));
    setSubAttachments([]);
  }

  async function handleRunGlobalConflictCheck() {
    setFeedback(null);
    try {
      const res = await apiFetch<ConflictCheckResult>(
        `/api/v1/projects/${project.id}/conflicts/check?include_drafts=true`
      );
      setConflictBanner(res.conflicts);
      if (!res.has_conflicts) {
        setFeedback({ type: "ok", msg: t("tasks.conflictCheckOk") });
      }
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("tasks.conflictCheckFailed") });
    }
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const parentId = createModalParent && createModalParent !== "root" ? createModalParent.id : null;
    const exclusive_scopes = scopesText
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const read_scopes = readScopesText
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const acceptance_criteria: AcceptanceCriterion[] = criteriaText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((desc, idx) => ({
        id: `ac_${idx + 1}`,
        type:
          desc.includes("测试") || desc.includes("日志") || /\b(test|tests|log|logs|build|ci)\b/i.test(desc)
            ? "automated_evidence"
            : "review_checklist",
        description: desc,
        required: true,
      }));

    try {
      await apiFetch(`/api/v1/projects/${project.id}/tasks`, {
        method: "POST",
        body: JSON.stringify({
          parent_id: parentId,
          title,
          description,
          goal_alignment: goalAlignment,
          priority,
          exclusive_scopes,
          read_scopes,
          acceptance_criteria,
          depends_on_task_ids: selectedDepIds,
        }),
      });
      setCreateModalParent(null);
      setFeedback({ type: "ok", msg: t("tasks.createdDraft", { title }) });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("tasks.createFailed") });
    }
  }

  async function handlePublish(task: TaskItem) {
    setFeedback(null);
    setConflictBanner([]);
    try {
      const updated = await apiFetch<TaskItem>(`/api/v1/projects/${project.id}/tasks/${task.id}/publish`, {
        method: "POST",
      });
      setFeedback({
        type: "ok",
        msg: updated.pending_human_publish
          ? t("tasks.publishedPendingHuman", { title: task.title })
          : t("tasks.publishedOk", {
              title: task.title,
              status: getStatusMeta(updated.status).label,
            }),
      });
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError && err.detail && typeof err.detail === "object" && "conflicts" in err.detail) {
        const detail = err.detail as { message?: string; conflicts: ConflictDetail[] };
        setConflictBanner(detail.conflicts || []);
        setFeedback({
          type: "err",
          msg: locale === "zh" && detail.message ? detail.message : t("tasks.publishBlocked"),
        });
      } else {
        setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("tasks.publishFailed") });
      }
    }
  }

  async function handleClaim(task: TaskItem) {
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/tasks/${task.id}/claim`, { method: "POST" });
      setFeedback({ type: "ok", msg: t("tasks.claimedOk", { title: task.title }) });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("tasks.claimFailed") });
    }
  }

  async function handleReleaseLease(task: TaskItem) {
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/tasks/${task.id}/lease/release`, {
        method: "POST",
        body: JSON.stringify({ reason: t("tasks.releaseReason") }),
      });
      setFeedback({ type: "ok", msg: t("tasks.releasedOk", { title: task.title }) });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("tasks.releaseFailed") });
    }
  }

  async function handleSaveDeps(e: React.FormEvent) {
    e.preventDefault();
    if (!depEditTask) return;
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/tasks/${depEditTask.id}/dependencies`, {
        method: "PUT",
        body: JSON.stringify({ depends_on_task_ids: depEditIds }),
      });
      setDepEditTask(null);
      setFeedback({ type: "ok", msg: t("tasks.depsUpdated") });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("tasks.depsUpdateFailed") });
    }
  }

  async function handleUploadAttachment(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    try {
      const meta = await apiFetch<{ filename: string; url: string; size_bytes: number }>(
        `/api/v1/projects/${project.id}/attachments`,
        { method: "POST", body: fd }
      );
      setSubAttachments((prev) => [...prev, meta]);
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("tasks.uploadFailed") });
    }
  }

  async function handleSubmitDeliverable(e: React.FormEvent) {
    e.preventDefault();
    if (!submitTask) return;
    setFeedback(null);
    const changed_scopes = subChangedScopes
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const res = await apiFetch<{ status: string; out_of_bounds_scopes: string[] }>(
        `/api/v1/projects/${project.id}/tasks/${submitTask.id}/submissions`,
        {
          method: "POST",
          body: JSON.stringify({
            summary: subSummary,
            deliverable_markdown: subMarkdown,
            git_branch: subBranch || null,
            pr_url: subPrUrl || null,
            changed_scopes,
            attachments: subAttachments,
          }),
        }
      );
      setSubmitTask(null);
      if (res.status === "scope_blocked") {
        setFeedback({
          type: "err",
          msg: t("tasks.submitScopeBlocked", { scopes: res.out_of_bounds_scopes.join(", ") }),
        });
      } else {
        setFeedback({ type: "ok", msg: t("tasks.submitOk", { title: submitTask.title }) });
      }
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("tasks.submitFailed") });
    }
  }

  // Build recursive tree rows
  const roots = tasks.filter((tItem) => !tItem.parent_id || !taskMap.has(tItem.parent_id));

  function renderTaskNode(task: TaskItem, depth: number, skipChildren = false): React.ReactNode {
    const children = tasks.filter((tItem) => tItem.parent_id === task.id);
    const meta = getStatusMeta(task.status);
    const latestAudit = latestAudits[task.id];
    const isAuditExpanded = Boolean(expandedAuditIds[task.id]);
    const isAuditing = auditingTaskId === task.id;
    const auditorDisabled = auditorConfig !== null && !auditorConfig.enabled;
    const auditBadge = latestAudit ? getAuditBadgeStyle(latestAudit.status) : null;

    return (
      <div key={task.id} className={depth > 0 ? "ml-5 pl-4 border-l border-zinc-200 mt-2.5" : "mt-3"}>
        <div
          className={`bg-white rounded-xl border px-4 py-3.5 transition ${
            task.is_lease_expired
              ? "border-rose-300"
              : "border-zinc-200 hover:border-zinc-300"
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
            <div className="space-y-2 flex-1 min-w-0">
              {/* Header row */}
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] rounded-md border font-medium ${meta.color}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${meta.dotColor}`} />
                  {meta.label}
                </span>
                {!task.is_leaf && (
                  <span className="px-2 py-0.5 text-[11px] rounded-md bg-zinc-100 border border-zinc-200 text-zinc-600 tabular-nums">
                    {t("tasks.parentBadge", { count: children.length })}
                  </span>
                )}
                {task.pending_human_publish && (
                  <span className="px-2 py-0.5 text-[11px] rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                    {t("tasks.pendingHumanPublish")}
                  </span>
                )}
                {task.is_lease_expired && (
                  <span className="px-2 py-0.5 text-[11px] rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                    {t("tasks.leaseExpired")}
                  </span>
                )}
                {latestAudit && auditBadge && (
                  <button
                    type="button"
                    onClick={() => toggleAuditExpand(task.id)}
                    title={isAuditExpanded ? t("auditor.collapseDetails") : t("auditor.expandDetails")}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md border font-medium transition ${auditBadge.badgeClass}`}
                  >
                    {latestAudit.status === "passed" ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : latestAudit.status === "warning" ? (
                      <AlertTriangle className="w-3 h-3" />
                    ) : (
                      <XCircle className="w-3 h-3" />
                    )}
                    <span>
                      {t("auditor.taskBadgeLabel")}: {auditBadge.label}
                    </span>
                    {latestAudit.score !== null && (
                      <span className="font-mono tabular-nums">
                        · {t("auditor.scoreLabel", { score: latestAudit.score })}
                      </span>
                    )}
                    {isAuditExpanded ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                )}
                <h3 className="font-semibold text-zinc-950 text-sm leading-snug">{task.title}</h3>
              </div>

              {/* Goal alignment & description */}
              {task.goal_alignment && (
                <div className="flex items-start gap-1.5 text-xs text-zinc-500">
                  <Target className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" />
                  <span>
                    <span className="font-medium text-zinc-700">{t("tasks.goalAlignmentPrefix")}</span>
                    {task.goal_alignment}
                  </span>
                </div>
              )}
              {task.description && <p className="text-xs text-zinc-600 leading-relaxed">{task.description}</p>}

              {/* Structured metadata strip */}
              {(task.exclusive_scopes.length > 0 ||
                task.depends_on_task_ids.length > 0 ||
                task.claimed_by_user_id) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-xs">
                  {task.exclusive_scopes.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 text-zinc-500 flex-wrap">
                      <Lock className="w-3 h-3 text-zinc-400 shrink-0" />
                      <span>{t("tasks.exclusiveScopesPrefix")}</span>
                      {task.exclusive_scopes.map((s) => (
                        <code key={s} className="scope-chip">
                          {s}
                        </code>
                      ))}
                    </span>
                  )}
                  {task.depends_on_task_ids.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 text-zinc-500 flex-wrap">
                      <Link2 className="w-3 h-3 text-zinc-400 shrink-0" />
                      <span>{t("tasks.dependsOnPrefix")}</span>
                      {task.depends_on_task_ids.map((did) => (
                        <span
                          key={did}
                          className="px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-700 text-[11px]"
                        >
                          {taskMap.get(did)?.title || did.slice(0, 6)}
                        </span>
                      ))}
                    </span>
                  )}
                  {task.claimed_by_user_id && (
                    <span className="text-zinc-700 font-medium">
                      {t("tasks.currentAssignee", {
                        name: memberMap.get(task.claimed_by_user_id) || t("common.member"),
                      })}
                    </span>
                  )}
                </div>
              )}

              {task.acceptance_criteria.length > 0 && (
                <div className="text-[11px] text-zinc-500 pt-0.5 leading-relaxed">
                  {t("tasks.acceptanceSummary", { count: task.acceptance_criteria.length })}
                  {task.acceptance_criteria.map((c) => c.description).join(" · ")}
                </div>
              )}

              {latestAudit && isAuditExpanded && (
                <div className="mt-2 rounded-lg border border-zinc-200 bg-zinc-50 p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                    <span className="font-semibold text-zinc-800 flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 text-zinc-700" />
                      {t("auditor.taskBadgeLabel")}
                    </span>
                    <span className="font-mono">
                      {t("auditor.runMeta", {
                        provider: latestAudit.provider,
                        model: latestAudit.model,
                        latency: latestAudit.latency_ms,
                        time: formatDateTime(latestAudit.created_at),
                      })}
                    </span>
                  </div>
                  <p className="text-zinc-700 leading-relaxed">
                    <span className="font-semibold text-zinc-900">{t("auditor.summaryLabel")}</span>
                    {latestAudit.summary || t("auditor.noSummary")}
                  </p>
                  {latestAudit.warnings.length > 0 && (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 space-y-1">
                      <div className="font-semibold text-amber-800 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {t("auditor.warningsTitle", { count: latestAudit.warnings.length })}
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-amber-900">
                        {latestAudit.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {latestAudit.suggestions.length > 0 && (
                    <div className="rounded-lg bg-white border border-zinc-200 p-2.5 space-y-1">
                      <div className="font-semibold text-zinc-900 flex items-center gap-1">
                        <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                        {t("auditor.suggestionsTitle", { count: latestAudit.suggestions.length })}
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-zinc-700">
                        {latestAudit.suggestions.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Normalized Action Cluster */}
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {canReadTask && !auditorDisabled && (
                <button
                  type="button"
                  onClick={() => void handleRunTaskAudit(task)}
                  disabled={isAuditing}
                  title={t("auditor.taskCheckBtn")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 bg-white text-zinc-700 font-medium hover:bg-zinc-50 disabled:opacity-50 disabled:cursor-not-allowed transition"
                >
                  {isAuditing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-zinc-500" />
                  )}
                  {isAuditing ? t("auditor.taskCheckingBtn") : t("auditor.taskCheckBtn")}
                </button>
              )}
              <button
                onClick={() => setDiscussionTaskId(task.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 bg-white text-zinc-700 font-medium hover:bg-zinc-50 transition"
                title={t("tasks.discussionTooltip")}
              >
                <MessageSquare className="w-3.5 h-3.5 text-zinc-500" />
                {t("tasks.discussion")}
              </button>
              {canManage && task.status !== "done" && (
                <button
                  onClick={() => openCreateModal(task)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition"
                  title={t("tasks.splitSubtaskTooltip")}
                >
                  <Split className="w-3.5 h-3.5 text-zinc-500" />
                  {t("tasks.splitSubtask")}
                </button>
              )}
              {canManage && task.status !== "done" && (
                <button
                  onClick={() => openDepEditModal(task)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition"
                >
                  <GitBranch className="w-3.5 h-3.5 text-zinc-500" />
                  {t("tasks.editDeps")}
                </button>
              )}
              {task.status === "in_progress" && (canRelease || task.claimed_by_user_id) && (
                <button
                  onClick={() => handleReleaseLease(task)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-amber-300 bg-amber-50/70 text-amber-800 hover:bg-amber-100 transition"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  {t("tasks.unlock")}
                </button>
              )}
              {canPublish && task.status === "draft" && (
                <button
                  onClick={() => handlePublish(task)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-zinc-900 text-white font-medium hover:bg-zinc-800 transition"
                >
                  <Play className="w-3.5 h-3.5" />
                  {task.pending_human_publish ? t("tasks.confirmHumanPublish") : t("tasks.publish")}
                </button>
              )}
              {canClaim && task.is_leaf && (task.status === "ready" || task.status === "rejected") && (
                <button
                  onClick={() => handleClaim(task)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-zinc-900 text-white font-medium hover:bg-zinc-800 transition"
                >
                  <Lock className="w-3.5 h-3.5" />
                  {t("tasks.claimLock")}
                </button>
              )}
              {canSubmit && task.is_leaf && task.status === "in_progress" && (
                <button
                  onClick={() => openSubmitModal(task)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700 transition"
                >
                  <Send className="w-3.5 h-3.5" />
                  {t("tasks.submitWork")}
                </button>
              )}
            </div>
          </div>
        </div>
        {!skipChildren && children.map((child) => renderTaskNode(child, depth + 1))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950">{t("tasks.headerTitle")}</h2>
          <p className="text-xs text-zinc-500 mt-0.5">{t("tasks.headerDesc")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("tree")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition ${
                viewMode === "tree"
                  ? "bg-white text-zinc-950 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <ListTree className="w-3.5 h-3.5" />
              {t("tasks.viewTree")}
            </button>
            <button
              type="button"
              onClick={() => setViewMode("dag")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition ${
                viewMode === "dag"
                  ? "bg-white text-zinc-950 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              {t("tasks.viewDag")}
            </button>
          </div>
          <button
            onClick={handleRunGlobalConflictCheck}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            {t("tasks.conflictCheckBtn")}
          </button>
          {canDraft && (
            <button
              onClick={() => openCreateModal(null)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              {t("tasks.newTopTaskBtn")}
            </button>
          )}
        </div>
      </div>

      {/* Status Filter Bar (Tree view) */}
      {viewMode === "tree" && tasks.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pb-1">
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg border transition ${
              statusFilter === "all"
                ? "bg-zinc-900 text-white border-zinc-900 font-medium"
                : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50"
            }`}
          >
            <span>{t("tasks.filterAll")}</span>
            <span className="font-mono text-[11px] opacity-75 tabular-nums">{statusCounts.all}</span>
          </button>
          {FILTER_STATUSES.map((st) => {
            const count = statusCounts[st] || 0;
            if (count === 0) return null;
            const meta = getStatusMeta(st);
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg border transition ${
                  active
                    ? "bg-zinc-900 text-white border-zinc-900 font-medium"
                    : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${meta.dotColor}`} />
                <span>{meta.label}</span>
                <span className="font-mono text-[11px] opacity-75 tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-xs border ${
            feedback.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-700"
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {conflictBanner.length > 0 && (
        <div className="rounded-xl bg-rose-50/70 border border-rose-200 border-l-4 border-l-rose-500 p-4 space-y-2">
          <div className="text-xs font-semibold text-rose-800 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            {t("tasks.conflictBannerTitle", { count: conflictBanner.length })}
          </div>
          {conflictBanner.map((c, idx) => (
            <div key={idx} className="text-xs text-rose-900 bg-white rounded-lg p-2.5 border border-rose-200/80">
              {formatConflictMessage(c, taskMap)}
            </div>
          ))}
        </div>
      )}

      {viewMode === "dag" ? (
        <TaskDagCanvas
          project={project}
          tasks={tasks}
          members={members}
          refreshTick={refreshTick}
          onPublish={handlePublish}
          onClaim={handleClaim}
          onReleaseLease={handleReleaseLease}
          onOpenDependencies={openDepEditModal}
          onOpenDiscussion={(tItem) => setDiscussionTaskId(tItem.id)}
          onOpenSubmit={openSubmitModal}
          onOpenCreateSubtask={(tItem) => openCreateModal(tItem)}
        />
      ) : roots.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-zinc-300 p-12 text-center text-xs text-zinc-500">
          {t("tasks.emptyState")}
        </div>
      ) : statusFilter === "all" ? (
        <div>{roots.map((r) => renderTaskNode(r, 0))}</div>
      ) : filteredFlatTasks.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-zinc-300 p-10 text-center text-xs text-zinc-500">
          {t("tasks.filterEmpty")}
        </div>
      ) : (
        <div>{filteredFlatTasks.map((tItem) => renderTaskNode(tItem, 0, true))}</div>
      )}

      {/* Create / Subtask Modal */}
      {createModalParent !== null && (
        <div className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateTask}
            className="bg-white rounded-xl border border-zinc-200 shadow-2xl max-w-xl w-full p-6 space-y-4 my-8"
          >
            <h3 className="text-sm font-semibold text-zinc-950">
              {createModalParent === "root"
                ? t("tasks.createModalRootTitle")
                : t("tasks.createModalSubtaskTitle", { title: createModalParent.title })}
            </h3>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("tasks.fieldTitle")}</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("tasks.fieldTitlePlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                {t("tasks.fieldGoalAlignment")}
              </label>
              <input
                required={createModalParent === "root"}
                value={goalAlignment}
                onChange={(e) => setGoalAlignment(e.target.value)}
                placeholder={t("tasks.fieldGoalAlignmentPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("tasks.fieldDesc")}</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("tasks.fieldScopes")}</label>
                <input
                  value={scopesText}
                  onChange={(e) => setScopesText(e.target.value)}
                  placeholder={t("tasks.fieldScopesPlaceholder")}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm font-mono text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("tasks.fieldPriority")}</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as "low" | "medium" | "high" | "urgent")}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm bg-white text-zinc-950 focus:border-zinc-900 focus:outline-none"
                >
                  <option value="low">{t("tasks.priorityLow")}</option>
                  <option value="medium">{t("tasks.priorityMedium")}</option>
                  <option value="high">{t("tasks.priorityHigh")}</option>
                  <option value="urgent">{t("tasks.priorityUrgent")}</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("tasks.fieldReadScopes")}</label>
              <input
                value={readScopesText}
                onChange={(e) => setReadScopesText(e.target.value)}
                placeholder={t("tasks.fieldReadScopesPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm font-mono text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("tasks.fieldCriteria")}</label>
              <textarea
                rows={3}
                value={criteriaText}
                onChange={(e) => setCriteriaText(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            {tasks.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("tasks.fieldDeps")}</label>
                <div className="max-h-28 overflow-y-auto rounded-lg border border-zinc-200 p-2 space-y-1 text-xs">
                  {tasks
                    .filter((tItem) => createModalParent === "root" || tItem.id !== createModalParent.id)
                    .map((tItem) => (
                      <label key={tItem.id} className="flex items-center gap-2 cursor-pointer text-zinc-700">
                        <input
                          type="checkbox"
                          checked={selectedDepIds.includes(tItem.id)}
                          onChange={(e) =>
                            setSelectedDepIds((prev) =>
                              e.target.checked ? [...prev, tItem.id] : prev.filter((id) => id !== tItem.id)
                            )
                          }
                          className="accent-zinc-900"
                        />
                        <span>{tItem.title}</span>
                      </label>
                    ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateModalParent(null)}
                className="px-3.5 py-2 text-xs rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs rounded-lg bg-zinc-900 text-white font-medium hover:bg-zinc-800"
              >
                {t("tasks.createDraftBtn")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Dependency Edit Modal */}
      {depEditTask && (
        <div className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveDeps}
            className="bg-white rounded-xl border border-zinc-200 shadow-2xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-sm font-semibold text-zinc-950">
              {t("tasks.depModalTitle", { title: depEditTask.title })}
            </h3>
            <p className="text-xs text-zinc-500">{t("tasks.depModalDesc")}</p>
            <div className="max-h-56 overflow-y-auto rounded-lg border border-zinc-200 p-3 space-y-2 text-xs">
              {tasks
                .filter((tItem) => tItem.id !== depEditTask.id)
                .map((tItem) => (
                  <label key={tItem.id} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={depEditIds.includes(tItem.id)}
                      onChange={(e) =>
                        setDepEditIds((prev) =>
                          e.target.checked ? [...prev, tItem.id] : prev.filter((id) => id !== tItem.id)
                        )
                      }
                      className="accent-zinc-900"
                    />
                    <span className="text-zinc-800">{tItem.title}</span>
                  </label>
                ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDepEditTask(null)}
                className="px-3.5 py-2 text-xs rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs rounded-lg bg-zinc-900 text-white font-medium hover:bg-zinc-800"
              >
                {t("tasks.depModalSave")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Submit Deliverable Modal */}
      {submitTask && (
        <div className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSubmitDeliverable}
            className="bg-white rounded-xl border border-zinc-200 shadow-2xl max-w-xl w-full p-6 space-y-4 my-8"
          >
            <h3 className="text-sm font-semibold text-zinc-950">
              {t("tasks.submitModalTitle", { title: submitTask.title })}
            </h3>
            <div className="text-xs bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-amber-900">
              {t("tasks.submitAllowedScopes")}
              <span className="font-mono font-semibold">
                {submitTask.exclusive_scopes.join(", ") || t("tasks.submitUnrestricted")}
              </span>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                {t("tasks.submitSummaryLabel")}
              </label>
              <input
                required
                value={subSummary}
                onChange={(e) => setSubSummary(e.target.value)}
                placeholder={t("tasks.submitSummaryPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                {t("tasks.submitChangedLabel")}
              </label>
              <input
                value={subChangedScopes}
                onChange={(e) => setSubChangedScopes(e.target.value)}
                placeholder={t("tasks.submitChangedPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm font-mono text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                value={subBranch}
                onChange={(e) => setSubBranch(e.target.value)}
                placeholder={t("tasks.submitBranchPlaceholder")}
                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-mono text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
              <input
                value={subPrUrl}
                onChange={(e) => setSubPrUrl(e.target.value)}
                placeholder={t("tasks.submitPrPlaceholder")}
                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                {t("tasks.submitMarkdownLabel")}
              </label>
              <textarea
                rows={4}
                value={subMarkdown}
                onChange={(e) => setSubMarkdown(e.target.value)}
                placeholder={t("tasks.submitMarkdownPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm font-mono text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-800 cursor-pointer hover:underline">
                <Upload className="w-3.5 h-3.5" />
                <span>{t("tasks.submitUpload")}</span>
                <input type="file" onChange={handleUploadAttachment} className="hidden" />
              </label>
              {subAttachments.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                  {subAttachments.map((a, idx) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-700">
                      {a.filename}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSubmitTask(null)}
                className="px-3.5 py-2 text-xs rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700"
              >
                {t("tasks.submitBtn")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Task Comments Drawer */}
      {discussionTask && (
        <TaskCommentsDrawer
          project={project}
          task={discussionTask}
          onClose={() => setDiscussionTaskId(null)}
          onRefresh={onRefresh}
          refreshTick={refreshTick}
        />
      )}
    </div>
  );
}
