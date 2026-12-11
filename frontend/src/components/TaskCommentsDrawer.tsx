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
import { useI18n } from "@/lib/i18n";
import type {
  Project,
  TaskComment,
  TaskCommentType,
  TaskItem,
  User,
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
  const { t, formatDateTime, getStatusMeta, getCommentTypeMeta } = useI18n();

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
          setErrorMsg(err instanceof Error ? err.message : t("comments.loadFailed"));
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [project.id, task.id, t]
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
      setErrorMsg(err instanceof Error ? err.message : t("comments.postFailed"));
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
      setErrorMsg(err instanceof Error ? err.message : t("comments.toggleFailed"));
    } finally {
      setTogglingIds((prev) => ({ ...prev, [comment.id]: false }));
    }
  }

  const statusMeta = getStatusMeta(task.status);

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
    discussion: t("comments.placeholderDiscussion"),
    blocker: t("comments.placeholderBlocker"),
    contract_change_request: t("comments.placeholderContract"),
  };

  return (
    <div
      className="fixed inset-0 bg-zinc-950/45 backdrop-blur-xs z-50 flex justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t("comments.dialogAria", { title: task.title })}
    >
      <div
        className="bg-white w-full max-w-xl h-full shadow-2xl border-l border-zinc-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200 bg-zinc-50/70 space-y-2.5 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] rounded-md border font-medium ${statusMeta.color}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotColor}`} />
                  {statusMeta.label}
                </span>
                <span className="text-[11px] font-medium text-zinc-700 bg-zinc-100 border border-zinc-200 px-2 py-0.5 rounded-md">
                  {t("comments.headerBadge")}
                </span>
              </div>
              <h3 className="text-sm font-semibold text-zinc-950 leading-snug break-words">
                {task.title}
              </h3>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => fetchComments(true)}
                disabled={refreshing || loading}
                className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/60 transition disabled:opacity-50"
                title={t("comments.refreshTooltip")}
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/60 transition"
                title={t("comments.closeTooltip")}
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
                className={`px-2.5 py-1 rounded-md font-medium transition tabular-nums ${
                  filterMode === "all"
                    ? "bg-zinc-900 text-white"
                    : "bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100"
                }`}
              >
                {t("comments.filterAll", { count: comments.length })}
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("unresolved")}
                className={`px-2.5 py-1 rounded-md font-medium transition tabular-nums ${
                  filterMode === "unresolved"
                    ? "bg-zinc-900 text-white"
                    : "bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100"
                }`}
              >
                {t("comments.filterUnresolved", { count: unresolvedCount })}
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("attention")}
                className={`px-2.5 py-1 rounded-md font-medium transition tabular-nums ${
                  filterMode === "attention"
                    ? "bg-amber-600 text-white"
                    : "bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100"
                }`}
              >
                {t("comments.filterAttention")}
                {attentionCount > 0 ? t("comments.attentionUnresolved", { count: attentionCount }) : ""}
              </button>
            </div>
            <span className="text-[11px] text-zinc-400">{t("comments.realtimeHint")}</span>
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
              {t("common.close")}
            </button>
          </div>
        )}

        {/* Comments timeline */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-[#fafafa]">
          {loading ? (
            <div className="py-16 text-center text-xs text-zinc-500">
              {t("comments.loading")}
            </div>
          ) : visibleComments.length === 0 ? (
            <div className="rounded-xl bg-white border border-dashed border-zinc-300 p-8 text-center space-y-2 my-6">
              <MessageSquare className="w-7 h-7 text-zinc-400 mx-auto" />
              <div className="text-xs font-semibold text-zinc-800">
                {comments.length === 0 ? t("comments.emptyNone") : t("comments.emptyFiltered")}
              </div>
              <p className="text-xs text-zinc-500 leading-relaxed max-w-sm mx-auto">
                {comments.length === 0 ? t("comments.emptyNoneDesc") : t("comments.emptyFilteredDesc")}
              </p>
            </div>
          ) : (
            visibleComments.map((comment) => {
              const typeMeta = getCommentTypeMeta(comment.comment_type);
              const isAgent = Boolean(comment.author_agent_name || comment.author_agent_token_id);
              const isMine = Boolean(currentUser && currentUser.id === comment.author_user_id);
              const canToggleResolve = canManage || !currentUser || isMine;
              const isToggling = Boolean(togglingIds[comment.id]);

              const cardBorderClass = comment.resolved
                ? "bg-zinc-50/90 border-zinc-200"
                : comment.comment_type === "blocker"
                  ? "bg-white border-rose-200 border-l-4 border-l-rose-500"
                  : comment.comment_type === "contract_change_request"
                    ? "bg-white border-amber-200 border-l-4 border-l-amber-500"
                    : "bg-white border-zinc-200";

              return (
                <div
                  key={comment.id}
                  className={`rounded-xl border p-3.5 space-y-2.5 transition ${cardBorderClass}`}
                >
                  {/* Top row: Author + Source Badge + Type Badge */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-semibold text-zinc-950">
                        {comment.author_user_name || t("comments.defaultAuthor")}
                        {isMine ? t("common.youSuffix") : ""}
                      </span>

                      {isAgent ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md bg-zinc-900 text-zinc-100 font-medium">
                          <Bot className="w-3 h-3 text-emerald-400" />
                          {comment.author_agent_name || t("comments.defaultAgent")}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md bg-zinc-100 text-zinc-600 border border-zinc-200">
                          <UserIcon className="w-3 h-3" />
                          {t("common.webUi")}
                        </span>
                      )}

                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md border font-medium ${typeMeta.color}`}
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
                            ? t("comments.reopenTooltip")
                            : t("comments.resolveTooltip")
                          : t("comments.resolveForbiddenTooltip")
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md border font-medium shrink-0 transition ${
                        comment.resolved
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                          : "bg-white text-zinc-600 border-zinc-300 hover:border-emerald-400 hover:text-emerald-700"
                      } disabled:opacity-50 disabled:cursor-not-allowed`}
                    >
                      {comment.resolved ? (
                        <>
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          <span>{t("comments.resolvedBadge")}</span>
                        </>
                      ) : (
                        <>
                          <Circle className="w-3 h-3" />
                          <span>{isToggling ? t("comments.resolving") : t("comments.markResolved")}</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Comment body */}
                  <div
                    className={`text-xs whitespace-pre-wrap break-words leading-relaxed ${
                      comment.resolved ? "text-zinc-500" : "text-zinc-800"
                    }`}
                  >
                    {comment.content}
                  </div>

                  {/* Footer timestamp */}
                  <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 pt-0.5 tabular-nums">
                    <span>{formatDateTime(comment.created_at)}</span>
                    {comment.resolved && canToggleResolve && (
                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={() => handleToggleResolved(comment)}
                        className="font-sans text-zinc-500 hover:text-zinc-900 hover:underline disabled:opacity-50"
                      >
                        {t("comments.reopen")}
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
          className="px-5 py-4 border-t border-zinc-200 bg-white space-y-3 shrink-0"
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-700">{t("comments.selectType")}</span>
              <span className="text-[11px] text-zinc-400">{t("comments.postingAs")}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COMMENT_TYPES.map((ct) => {
                const meta = getCommentTypeMeta(ct);
                const active = commentType === ct;
                return (
                  <button
                    key={ct}
                    type="button"
                    onClick={() => setCommentType(ct)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border font-medium transition ${
                      active ? meta.activeColor : `${meta.color} hover:opacity-90`
                    }`}
                  >
                    {renderTypeIcon(ct)}
                    {meta.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-zinc-500">{getCommentTypeMeta(commentType).hint}</p>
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
                canRead ? placeholderByType[commentType] : t("comments.noPermissionPlaceholder")
              }
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 disabled:bg-zinc-100"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">{t("comments.notifyHint")}</span>
            <button
              type="submit"
              disabled={!canRead || submitting || !content.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? t("comments.sending") : t("comments.send")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
