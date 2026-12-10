"use client";

import { useState } from "react";
import {
  AlertTriangle,
  GitBranch,
  Link2,
  ListTree,
  Lock,
  MessageSquare,
  Network,
  Play,
  Plus,
  Send,
  ShieldCheck,
  Split,
  Unlock,
  Upload,
} from "lucide-react";

import TaskCommentsDrawer from "@/components/TaskCommentsDrawer";
import TaskDagCanvas from "@/components/TaskDagCanvas";
import { ApiError, apiFetch } from "@/lib/api";
import {
  STATUS_META,
  type AcceptanceCriterion,
  type ConflictCheckResult,
  type ConflictDetail,
  type Member,
  type Project,
  type TaskItem,
} from "@/lib/types";

interface Props {
  project: Project;
  tasks: TaskItem[];
  members: Member[];
  onRefresh: () => Promise<void>;
  refreshTick?: number;
}

export default function TasksTab({ project, tasks, members, onRefresh, refreshTick = 0 }: Props) {
  const canDraft = project.my_permissions.includes("task:draft") || project.my_permissions.includes("task:manage");
  const canManage = project.my_permissions.includes("task:manage");
  const canPublish = project.my_permissions.includes("task:publish");
  const canClaim = project.my_permissions.includes("task:claim");
  const canSubmit = project.my_permissions.includes("task:submit");
  const canRelease = project.my_permissions.includes("task:release_lease");

  const memberMap = new Map(members.map((m) => [m.user_id, m.display_name]));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  const [conflictBanner, setConflictBanner] = useState<ConflictDetail[]>([]);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [viewMode, setViewMode] = useState<"tree" | "dag">("tree");

  // Create / Subtask Modal state
  const [createModalParent, setCreateModalParent] = useState<TaskItem | null | "root">(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [goalAlignment, setGoalAlignment] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [scopesText, setScopesText] = useState("");
  const [readScopesText, setReadScopesText] = useState("");
  const [criteriaText, setCriteriaText] = useState("单元测试通过\n代码/成果符合项目总目标与契约");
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

  function openCreateModal(parent: TaskItem | null) {
    setCreateModalParent(parent ?? "root");
    setTitle("");
    setDescription("");
    setGoalAlignment(parent ? `承接父任务「${parent.title}」` : "");
    setPriority("medium");
    setScopesText(parent ? parent.exclusive_scopes.join(", ") : "");
    setReadScopesText("");
    setCriteriaText("核心验收条件已满足");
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
        setFeedback({ type: "ok", msg: "全局冲突体检通过：所有任务无循环依赖、无父子越界、无并行领地重叠！" });
      }
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "体检失败" });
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
        type: desc.includes("测试") || desc.includes("日志") ? "automated_evidence" : "review_checklist",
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
      setFeedback({ type: "ok", msg: `已创建任务「${title}」（草稿状态），检查无冲突后点击发布即可生效。` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "创建失败" });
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
          ? `任务「${task.title}」已提交发布申请，等待人类在网页端最终确认。`
          : `任务「${task.title}」已通过冲突体检并发布（状态：${STATUS_META[updated.status]?.label || updated.status}）。`,
      });
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError && err.detail && typeof err.detail === "object" && "conflicts" in err.detail) {
        const detail = err.detail as { message?: string; conflicts: ConflictDetail[] };
        setConflictBanner(detail.conflicts || []);
        setFeedback({ type: "err", msg: detail.message || "发布被防冲突引擎硬拦截" });
      } else {
        setFeedback({ type: "err", msg: err instanceof Error ? err.message : "发布失败" });
      }
    }
  }

  async function handleClaim(task: TaskItem) {
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/tasks/${task.id}/claim`, { method: "POST" });
      setFeedback({ type: "ok", msg: `已认领任务「${task.title}」并锁定其领地范围。` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "认领失败" });
    }
  }

  async function handleReleaseLease(task: TaskItem) {
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/tasks/${task.id}/lease/release`, {
        method: "POST",
        body: JSON.stringify({ reason: "在 Web 控制台主动/强制释放锁" }),
      });
      setFeedback({ type: "ok", msg: `已释放任务「${task.title}」的占用锁，现可重新认领。` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "释放锁失败" });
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
      setFeedback({ type: "ok", msg: "任务先后依赖已更新" });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "更新依赖失败" });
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
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "附件上传失败" });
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
          msg: `交付物因越界改动被拦截（越界：${res.out_of_bounds_scopes.join(", ")}）！请回退越界文件或前往「验收工作台」由 PM 特批豁免。`,
        });
      } else {
        setFeedback({ type: "ok", msg: `任务「${submitTask.title}」已提交交付物，进入待验收队列！` });
      }
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "提交失败" });
    }
  }

  // Build recursive tree rows
  const roots = tasks.filter((t) => !t.parent_id || !taskMap.has(t.parent_id));

  function renderTaskNode(task: TaskItem, depth: number): React.ReactNode {
    const children = tasks.filter((t) => t.parent_id === task.id);
    const meta = STATUS_META[task.status] || { label: task.status, color: "bg-slate-100 text-slate-700" };

    return (
      <div key={task.id} className={depth > 0 ? "ml-6 pl-4 border-l-2 border-slate-200 mt-2.5" : "mt-3"}>
        <div className="bg-white rounded-xl border border-slate-200 p-4 hover:border-indigo-300 transition shadow-xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
            <div className="space-y-1.5 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`px-2 py-0.5 text-xs rounded-full border font-medium ${meta.color}`}>
                  {meta.label}
                </span>
                {!task.is_leaf && (
                  <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-600">
                    父任务（含 {children.length} 个子任务）
                  </span>
                )}
                {task.pending_human_publish && (
                  <span className="px-2 py-0.5 text-xs rounded-full bg-amber-100 text-amber-800 font-medium">
                    等待人类终审发布
                  </span>
                )}
                {task.is_lease_expired && (
                  <span className="px-2 py-0.5 text-xs rounded-full bg-rose-100 text-rose-700 font-medium">
                    锁已超时停滞
                  </span>
                )}
                <h3 className="font-bold text-slate-900 text-sm">{task.title}</h3>
              </div>

              {task.goal_alignment && (
                <div className="text-xs text-indigo-700 bg-indigo-50/70 inline-block px-2 py-0.5 rounded">
                  目标对齐：{task.goal_alignment}
                </div>
              )}
              {task.description && <p className="text-xs text-slate-600">{task.description}</p>}

              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                {task.exclusive_scopes.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-slate-600">
                    <Lock className="w-3 h-3 text-amber-600" />
                    独占领地：
                    {task.exclusive_scopes.map((s) => (
                      <code key={s} className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900">
                        {s}
                      </code>
                    ))}
                  </span>
                )}
                {task.depends_on_task_ids.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-slate-600">
                    <Link2 className="w-3 h-3 text-sky-600" />
                    前置依赖：
                    {task.depends_on_task_ids.map((did) => (
                      <span key={did} className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800">
                        {taskMap.get(did)?.title || did.slice(0, 6)}
                      </span>
                    ))}
                  </span>
                )}
                {task.claimed_by_user_id && (
                  <span className="text-indigo-700 font-medium">
                    当前执行：{memberMap.get(task.claimed_by_user_id) || "成员"}
                  </span>
                )}
              </div>

              {task.acceptance_criteria.length > 0 && (
                <div className="text-xs text-slate-500 pt-1">
                  验收标准（{task.acceptance_criteria.length} 项）：
                  {task.acceptance_criteria.map((c) => c.description).join(" · ")}
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                onClick={() => setDiscussionTaskId(task.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-indigo-200 bg-indigo-50/70 text-indigo-700 font-medium hover:bg-indigo-100 transition"
                title="查看与发表任务讨论、阻塞求助或契约变更留言"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                讨论
              </button>
              {canManage && task.status !== "done" && (
                <button
                  onClick={() => openCreateModal(task)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                  title="拆解子任务"
                >
                  <Split className="w-3.5 h-3.5" />
                  拆子任务
                </button>
              )}
              {canManage && task.status !== "done" && (
                <button
                  onClick={() => openDepEditModal(task)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  排依赖
                </button>
              )}
              {canPublish && task.status === "draft" && (
                <button
                  onClick={() => handlePublish(task)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  <Play className="w-3.5 h-3.5" />
                  {task.pending_human_publish ? "人类确认发布" : "发布"}
                </button>
              )}
              {canClaim && task.is_leaf && (task.status === "ready" || task.status === "rejected") && (
                <button
                  onClick={() => handleClaim(task)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-sky-600 text-white font-medium hover:bg-sky-700"
                >
                  <Lock className="w-3.5 h-3.5" />
                  认领上锁
                </button>
              )}
              {canSubmit && task.is_leaf && task.status === "in_progress" && (
                <button
                  onClick={() => openSubmitModal(task)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700"
                >
                  <Send className="w-3.5 h-3.5" />
                  交作业
                </button>
              )}
              {task.status === "in_progress" && (canRelease || task.claimed_by_user_id) && (
                <button
                  onClick={() => handleReleaseLease(task)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-amber-300 text-amber-800 hover:bg-amber-50"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  解锁
                </button>
              )}
            </div>
          </div>
        </div>
        {children.map((child) => renderTaskNode(child, depth + 1))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">多级父子任务树与防冲突编排</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            每个任务明确服务总目标、划定独占领地（Scope）和验收清单；并行领地重叠会被自动拦截。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("tree")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition ${
                viewMode === "tree"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
            >
              <ListTree className="w-3.5 h-3.5" />
              树形列表
            </button>
            <button
              type="button"
              onClick={() => setViewMode("dag")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition ${
                viewMode === "dag"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              DAG 依赖画布
            </button>
          </div>
          <button
            onClick={handleRunGlobalConflictCheck}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            一键冲突体检
          </button>
          {canDraft && (
            <button
              onClick={() => openCreateModal(null)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
            >
              <Plus className="w-4 h-4" />
              新建顶层任务
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-sm border ${
            feedback.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-700"
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {conflictBanner.length > 0 && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 space-y-2">
          <div className="text-sm font-bold text-rose-800 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            检测到 {conflictBanner.length} 处冲突（需解决后才可并行发布）
          </div>
          {conflictBanner.map((c, idx) => (
            <div key={idx} className="text-xs text-rose-900 bg-white/80 rounded-lg p-2.5 border border-rose-100">
              {c.message}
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
          onOpenDiscussion={(t) => setDiscussionTaskId(t.id)}
          onOpenSubmit={openSubmitModal}
          onOpenCreateSubtask={(t) => openCreateModal(t)}
        />
      ) : roots.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center text-sm text-slate-500">
          还没有拆解任何任务。你可以在这里手动新建，或者直接把 PM 的 Agent 接入进来，让 Agent 帮你把项目总目标拆成任务树！
        </div>
      ) : (
        <div>{roots.map((r) => renderTaskNode(r, 0))}</div>
      )}

      {/* Create / Subtask Modal */}
      {createModalParent !== null && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateTask}
            className="bg-white rounded-2xl shadow-2xl max-w-xl w-full p-6 space-y-4 my-8"
          >
            <h3 className="text-base font-bold text-slate-900">
              {createModalParent === "root"
                ? "新建顶层任务"
                : `为「${createModalParent.title}」拆解子任务`}
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">任务名称 *</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：实现用户登录后端接口"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                目标对齐（本任务如何服务项目总目标）*
              </label>
              <input
                required={createModalParent === "root"}
                value={goalAlignment}
                onChange={(e) => setGoalAlignment(e.target.value)}
                placeholder="例如：为线上书店提供安全的用户身份认证入口"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">详细任务说明</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  独占领地 Scope（逗号分隔，防冲突核心）
                </label>
                <input
                  value={scopesText}
                  onChange={(e) => setScopesText(e.target.value)}
                  placeholder="backend/auth/**, doc:chapter-2"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">优先级</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as "low" | "medium" | "high" | "urgent")}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="low">低 (Low)</option>
                  <option value="medium">中 (Medium)</option>
                  <option value="high">高 (High)</option>
                  <option value="urgent">紧急 (Urgent)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                只读参考范围（可选，逗号分隔）
              </label>
              <input
                value={readScopesText}
                onChange={(e) => setReadScopesText(e.target.value)}
                placeholder="docs/api-contract.md"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                结构化验收标准（每行一条，均为必过项）
              </label>
              <textarea
                rows={3}
                value={criteriaText}
                onChange={(e) => setCriteriaText(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            {tasks.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">前置依赖任务（可选）</label>
                <div className="max-h-28 overflow-y-auto rounded-lg border border-slate-200 p-2 space-y-1 text-xs">
                  {tasks
                    .filter((t) => createModalParent === "root" || t.id !== createModalParent.id)
                    .map((t) => (
                      <label key={t.id} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedDepIds.includes(t.id)}
                          onChange={(e) =>
                            setSelectedDepIds((prev) =>
                              e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id)
                            )
                          }
                        />
                        <span>{t.title}</span>
                      </label>
                    ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateModalParent(null)}
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 text-slate-600"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-sm rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                创建草稿
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Dependency Edit Modal */}
      {depEditTask && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveDeps} className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">编排前置依赖：{depEditTask.title}</h3>
            <p className="text-xs text-slate-500">勾选必须在本任务之前验收完成的任务（自动禁止循环依赖）：</p>
            <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 p-3 space-y-2 text-sm">
              {tasks
                .filter((t) => t.id !== depEditTask.id)
                .map((t) => (
                  <label key={t.id} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={depEditIds.includes(t.id)}
                      onChange={(e) =>
                        setDepEditIds((prev) =>
                          e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id)
                        )
                      }
                    />
                    <span className="text-slate-800">{t.title}</span>
                  </label>
                ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDepEditTask(null)}
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 text-slate-600"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-sm rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                保存依赖
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Submit Deliverable Modal */}
      {submitTask && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSubmitDeliverable}
            className="bg-white rounded-2xl shadow-2xl max-w-xl w-full p-6 space-y-4 my-8"
          >
            <h3 className="text-base font-bold text-slate-900">提交任务交付物：{submitTask.title}</h3>
            <div className="text-xs bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-amber-900">
              本任务允许修改的领地：
              <span className="font-mono font-semibold">{submitTask.exclusive_scopes.join(", ") || "未限定"}</span>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">交付摘要 *</label>
              <input
                required
                value={subSummary}
                onChange={(e) => setSubSummary(e.target.value)}
                placeholder="例如：完成登录接口并通过 12 项单元测试"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                实际改动清单（逗号分隔，网关将自动做越界检测）
              </label>
              <input
                value={subChangedScopes}
                onChange={(e) => setSubChangedScopes(e.target.value)}
                placeholder="backend/auth/login.py, backend/auth/test_login.py"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                value={subBranch}
                onChange={(e) => setSubBranch(e.target.value)}
                placeholder="Git 分支名（可选）"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
              <input
                value={subPrUrl}
                onChange={(e) => setSubPrUrl(e.target.value)}
                placeholder="PR / 外部成果链接（可选）"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Markdown 交付说明 / 文档正文（非纯代码任务可直接贴在这里）
              </label>
              <textarea
                rows={4}
                value={subMarkdown}
                onChange={(e) => setSubMarkdown(e.target.value)}
                placeholder="填写测试结果、接口说明或调研报告内容..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-700 cursor-pointer hover:underline">
                <Upload className="w-4 h-4" />
                <span>上传交付附件（最大 10MB）</span>
                <input type="file" onChange={handleUploadAttachment} className="hidden" />
              </label>
              {subAttachments.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                  {subAttachments.map((a, idx) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      📎 {a.filename}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSubmitTask(null)}
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 text-slate-600"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-sm rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700"
              >
                提交并触发越界检查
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
