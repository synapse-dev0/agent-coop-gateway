"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Circle,
  FileEdit,
  MessageSquare,
  RefreshCw,
  Send,
  User as UserIcon,
  X,
} from "lucide-react";

import { apiFetch, getStoredUser } from "@/lib/api";
import {
  COMMENT_TYPE_META,
  STATUS_META,
  type Project,
  type TaskComment,
  type TaskCommentType,
  type TaskItem,
  type User,
} from "@/lib/types";

interface Props {
  project: Project;
  task: TaskItem;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  refreshTick?: number;
}

type FilterMode = "all" | "unresolved" | "attention";

const COMMENT_TYPES: TaskCommentType[] = [
  "discussion",
  "blocker",
  "contract_change_request",
];

function renderTypeIcon(type: TaskCommentType) {
  switch (type) {
    case "blocker":
      return <AlertTriangle className="w-3 h-3" />;
    case "contract_change_request":
      return <FileEdit className="w-3 h-3" />;
    default:
      return <MessageSquare className="w-3 h-3" />;
  }
}

export default function TaskCommentsDrawer({
  project,
  task,
  onClose,
  onRefresh,
  refreshTick = 0,
}: Props) {
  const canRead = project.my_permissions.includes("task:read");
  const canManage = project.my_permissions.includes("task:manage");
  const currentUser = getStoredUser<User>();

  const [comments, setComments] = useState<TaskComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filterMode, setFilterMode] = useState<FilterMode>("all");

  const [commentType, setCommentType] = useState<TaskCommentType>("discussion");
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [togglingIds, setTogglingIds] = useState<Record<string, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef<number>(0);

  const fetchComments = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      try {
        const list = await apiFetch<TaskComment[]>(
          `/api/v1/projects/${project.id}/tasks/${task.id}/comments`
        );
        const sorted = [...list].sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        );
        setComments(sorted);
        setErrorMsg(null);
      } catch (err) {
        if (!silent) {
          setErrorMsg(err instanceof Error ? err.message : "加载任务留言失败");
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [project.id, task.id]
  );

  // Initial load when task changes
  useEffect(() => {
    prevCountRef.current = 0;
    fetchComments(false);
  }, [fetchComments]);

  // Real-time SSE sync when parent page receives task.comment_created
  useEffect(() => {
    if (refreshTick > 0) {
      fetchComments(true);
    }
  }, [refreshTick, fetchComments]);

  // Auto-scroll to newest comment when comment count increases
  useEffect(() => {
    if (comments.length > prevCountRef.current) {
      listEndRef.current?.scrollIntoView({ behavior: prevCountRef.current === 0 ? "auto" : "smooth" });
    }
    prevCountRef.current = comments.length;
  }, [comments.length]);

  // Close on Escape key
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed || submitting) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await apiFetch<TaskComment>(
        `/api/v1/projects/${project.id}/tasks/${task.id}/comments`,
        {
          method: "POST",
          body: JSON.stringify({
            content: trimmed,
            comment_type: commentType,
          }),
        }
      );
      setComments((prev) =>
        prev.some((c) => c.id === created.id)
          ? prev.map((c) => (c.id === created.id ? created : c))
          : [...prev, created]
      );
      setContent("");
      setCommentType("discussion");
      setFilterMode("all");
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "发表留言失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleResolved(comment: TaskComment) {
    if (togglingIds[comment.id]) return;
    setTogglingIds((prev) => ({ ...prev, [comment.id]: true }));
    setErrorMsg(null);
    try {
      const updated = await apiFetch<TaskComment>(
        `/api/v1/projects/${project.id}/tasks/${task.id}/comments/${comment.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ resolved: !comment.resolved }),
        }
      );
      setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "更新解决状态失败");
    } finally {
      setTogglingIds((prev) => ({ ...prev, [comment.id]: false }));
    }
  }

  const statusMeta = STATUS_META[task.status] || {
    label: task.status,
    color: "bg-slate-100 text-slate-700 border-slate-200",
  };

  const unresolvedCount = comments.filter((c) => !c.resolved).length;
  const attentionCount = comments.filter(
    (c) =>
      !c.resolved &&
      (c.comment_type === "blocker" || c.comment_type === "contract_change_request")
  ).length;

  const visibleComments = comments.filter((c) => {
    if (filterMode === "unresolved") return !c.resolved;
    if (filterMode === "attention") {
      return c.comment_type === "blocker" || c.comment_type === "contract_change_request";
    }
    return true;
  });

  const placeholderByType: Record<TaskCommentType, string> = {
    discussion: "输入讨论内容、上下文补充或交接说明（支持 Ctrl/Cmd + Enter 快捷发送）...",
    blocker: "描述当前阻塞点、缺失的前置条件以及需要谁协助处理...",
    contract_change_request: "说明需要调整的契约接口路径、字段名称及变更原因，提交 PM 评估...",
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/40 z-50 flex justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`任务讨论：${task.title}`}
    >
      <div
        className="bg-white w-full max-w-xl h-full shadow-2xl border-l border-slate-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 space-y-2.5 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`px-2 py-0.5 text-xs rounded-full border font-medium ${statusMeta.color}`}
                >
                  {statusMeta.label}
                </span>
                <span className="text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-full">
                  任务讨论与契约留言
                </span>
              </div>
              <h3 className="text-base font-bold text-slate-900 leading-snug break-words">
                {task.title}
              </h3>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => fetchComments(true)}
                disabled={refreshing || loading}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition disabled:opacity-50"
                title="手动刷新留言"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition"
                title="关闭讨论抽屉 (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Filter & summary bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setFilterMode("all")}
                className={`px-2.5 py-1 rounded-lg font-medium transition ${
                  filterMode === "all"
                    ? "bg-slate-900 text-white"
                    : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                }`}
              >
                全部 ({comments.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("unresolved")}
                className={`px-2.5 py-1 rounded-lg font-medium transition ${
                  filterMode === "unresolved"
                    ? "bg-indigo-600 text-white"
                    : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                }`}
              >
                待解决 ({unresolvedCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("attention")}
                className={`px-2.5 py-1 rounded-lg font-medium transition ${
                  filterMode === "attention"
                    ? "bg-amber-600 text-white"
                    : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                }`}
              >
                阻塞 / 契约变更
                {attentionCount > 0 ? ` (${attentionCount} 未解决)` : ""}
              </button>
            </div>
            <span className="text-[11px] text-slate-400">支持 Web 与 MCP 实时互通</span>
          </div>
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="mx-5 mt-3 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700 flex items-center justify-between gap-2 shrink-0">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-rose-500 hover:text-rose-800 font-medium shrink-0"
            >
              关闭
            </button>
          </div>
        )}

        {/* Comments timeline */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-slate-50/40">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">
              正在加载任务讨论记录...
            </div>
          ) : visibleComments.length === 0 ? (
            <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center space-y-2 my-6">
              <MessageSquare className="w-7 h-7 text-slate-400 mx-auto" />
              <div className="text-sm font-medium text-slate-700">
                {comments.length === 0 ? "暂无任务留言" : "当前筛选条件下没有留言"}
              </div>
              <p className="text-xs text-slate-500 leading-relaxed max-w-sm mx-auto">
                {comments.length === 0
                  ? "可在此发起普通讨论、上报阻塞求助或提出契约变更请求；外部 Agent 也可通过 MCP 工具实时参与发言。"
                  : "切换到「全部」即可查看历史或已解决的讨论记录。"}
              </p>
            </div>
          ) : (
            visibleComments.map((comment) => {
              const typeMeta = COMMENT_TYPE_META[comment.comment_type] || COMMENT_TYPE_META.discussion;
              const isAgent = Boolean(comment.author_agent_name || comment.author_agent_token_id);
              const isMine = Boolean(currentUser && currentUser.id === comment.author_user_id);
              const canToggleResolve = canManage || !currentUser || isMine;
              const isToggling = Boolean(togglingIds[comment.id]);

              const cardBorderClass = comment.resolved
                ? "bg-slate-50/90 border-slate-200"
                : comment.comment_type === "blocker"
                  ? "bg-white border-rose-200 shadow-xs"
                  : comment.comment_type === "contract_change_request"
                    ? "bg-white border-amber-200 shadow-xs"
                    : "bg-white border-slate-200 shadow-xs";

              return (
                <div
                  key={comment.id}
                  className={`rounded-xl border p-3.5 space-y-2.5 transition ${cardBorderClass}`}
                >
                  {/* Top row: Author + Source Badge + Type Badge */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-slate-900">
                        {comment.author_user_name || "项目成员"}
                        {isMine ? "（我）" : ""}
                      </span>

                      {isAgent ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-medium">
                          <Bot className="w-3 h-3" />
                          {comment.author_agent_name || "Agent 工牌发言"}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                          <UserIcon className="w-3 h-3" />
                          本人网页操作
                        </span>
                      )}

                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-full border font-medium ${typeMeta.color}`}
                      >
                        {renderTypeIcon(comment.comment_type)}
                        {typeMeta.label}
                      </span>
                    </div>

                    {/* Resolved checkbox / toggle button */}
                    <button
                      type="button"
                      disabled={!canToggleResolve || isToggling}
                      onClick={() => handleToggleResolved(comment)}
                      title={
                        canToggleResolve
                          ? comment.resolved
                            ? "点击重新打开该留言"
                            : "点击标记该留言为已解决"
                          : "仅留言作者本人或拥有任务管理权限的 PM/Owner 可切换解决状态"
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full border font-medium shrink-0 transition ${
                        comment.resolved
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                          : "bg-white text-slate-600 border-slate-300 hover:border-emerald-400 hover:text-emerald-700"
                      } disabled:opacity-50 disabled:cursor-not-allowed`}
                    >
                      {comment.resolved ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          <span>已解决</span>
                        </>
                      ) : (
                        <>
                          <Circle className="w-3.5 h-3.5" />
                          <span>{isToggling ? "处理中..." : "标记已解决"}</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Comment body */}
                  <div
                    className={`text-sm whitespace-pre-wrap break-words leading-relaxed ${
                      comment.resolved ? "text-slate-500" : "text-slate-800"
                    }`}
                  >
                    {comment.content}
                  </div>

                  {/* Footer timestamp */}
                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-0.5">
                    <span>{new Date(comment.created_at).toLocaleString("zh-CN")}</span>
                    {comment.resolved && canToggleResolve && (
                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={() => handleToggleResolved(comment)}
                        className="text-slate-500 hover:text-indigo-600 hover:underline disabled:opacity-50"
                      >
                        重新打开
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={listEndRef} />
        </div>

        {/* Composer footer */}
        <form
          onSubmit={handleSubmit}
          className="px-5 py-4 border-t border-slate-200 bg-white space-y-3 shrink-0"
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">选择留言类型</span>
              <span className="text-[11px] text-slate-400">当前以「本人网页操作」身份发言</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COMMENT_TYPES.map((t) => {
                const meta = COMMENT_TYPE_META[t];
                const active = commentType === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setCommentType(t)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border font-medium transition ${
                      active ? meta.activeColor : `${meta.color} hover:opacity-90`
                    }`}
                  >
                    {renderTypeIcon(t)}
                    {meta.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500">{COMMENT_TYPE_META[commentType].hint}</p>
          </div>

          <div>
            <textarea
              rows={3}
              required
              disabled={!canRead || submitting}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSubmit(e);
                }
              }}
              placeholder={
                canRead ? placeholderByType[commentType] : "当前账号无 task:read 权限，无法发表留言"
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 disabled:bg-slate-100"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">
              发表后将实时通知项目成员与订阅该事件的协作 Agent
            </span>
            <button
              type="submit"
              disabled={!canRead || submitting || !content.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? "发送中..." : "发表留言"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
