"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, FileCheck2, ShieldAlert, XCircle } from "lucide-react";

import { apiFetch, getApiBase } from "@/lib/api";
import type { Project, Submission, TaskItem } from "@/lib/types";

interface Props {
  project: Project;
  tasks: TaskItem[];
  submissions: Submission[];
  onRefresh: () => Promise<void>;
}

export default function ReviewsTab({ project, tasks, submissions, onRefresh }: Props) {
  const canWaive = project.my_permissions.includes("task:waive_scope");
  const canReview =
    project.my_permissions.includes("task:review") || project.my_permissions.includes("task:approve");

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const scopeBlockedSubs = submissions.filter((s) => s.status === "scope_blocked");
  const inReviewTasks = tasks.filter((t) => t.status === "in_review");

  const [waiveTarget, setWaiveTarget] = useState<Submission | null>(null);
  const [waiveReason, setWaiveReason] = useState("");
  const [reviewTaskTarget, setReviewTaskTarget] = useState<TaskItem | null>(null);
  const [checklist, setChecklist] = useState<Record<string, { passed: boolean; note: string }>>({});
  const [comment, setComment] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  function openReviewModal(task: TaskItem) {
    setReviewTaskTarget(task);
    setComment("");
    const init: Record<string, { passed: boolean; note: string }> = {};
    for (const c of task.acceptance_criteria) {
      init[c.id] = { passed: true, note: "" };
    }
    setChecklist(init);
  }

  async function handleWaive(e: React.FormEvent) {
    e.preventDefault();
    if (!waiveTarget) return;
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/submissions/${waiveTarget.id}/waive-scope`, {
        method: "POST",
        body: JSON.stringify({ reason: waiveReason }),
      });
      setWaiveTarget(null);
      setWaiveReason("");
      setFeedback({ type: "ok", msg: "已特批豁免越界修改，该任务已进入待验收队列" });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "豁免失败" });
    }
  }

  async function handleReviewSubmit(decision: "approve" | "reject") {
    if (!reviewTaskTarget) return;
    setFeedback(null);
    const checklist_results = reviewTaskTarget.acceptance_criteria.map((c) => ({
      criteria_id: c.id,
      passed: checklist[c.id]?.passed ?? false,
      note: checklist[c.id]?.note ?? "",
    }));
    try {
      await apiFetch(`/api/v1/projects/${project.id}/tasks/${reviewTaskTarget.id}/reviews`, {
        method: "POST",
        body: JSON.stringify({ decision, comment, checklist_results }),
      });
      setReviewTaskTarget(null);
      setFeedback({
        type: "ok",
        msg: decision === "approve" ? "验收通过！下游依赖与父任务进度已自动更新。" : "已打回任务并通知执行方修改。",
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "评审提交失败" });
    }
  }

  return (
    <div className="space-y-6">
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

      {/* Out-of-bounds blocked submissions */}
      {scopeBlockedSubs.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-base font-bold text-rose-700 flex items-center gap-2">
            <ShieldAlert className="w-5 h-5" />
            越界修改拦截队列（需回退或 PM 特批豁免）
          </h2>
          {scopeBlockedSubs.map((sub) => {
            const t = taskMap.get(sub.task_id);
            return (
              <div key={sub.id} className="bg-rose-50/60 rounded-2xl border border-rose-200 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-slate-900">{t?.title || sub.task_id}</span>
                    <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-medium">
                      越界已拦截
                    </span>
                  </div>
                  {canWaive && (
                    <button
                      onClick={() => {
                        setWaiveTarget(sub);
                        setWaiveReason("");
                      }}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700"
                    >
                      PM 特批豁免并放行验收
                    </button>
                  )}
                </div>
                <p className="text-sm text-slate-700">{sub.summary}</p>
                <div className="text-xs">
                  <span className="font-semibold text-rose-700">越界路径/标签：</span>
                  {sub.out_of_bounds_scopes.map((s) => (
                    <span key={s} className="ml-1.5 px-2 py-0.5 rounded bg-rose-100 font-mono text-rose-800">
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pending Review Queue */}
      <div className="space-y-4">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <FileCheck2 className="w-5 h-5 text-purple-600" />
          待验收任务队列（{inReviewTasks.length}）
        </h2>

        {inReviewTasks.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
            目前没有待验收的交付物。
          </div>
        ) : (
          inReviewTasks.map((task) => {
            const latestSub = submissions.find((s) => s.task_id === task.id && s.status !== "scope_blocked");
            return (
              <div key={task.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-bold text-slate-900">{task.title}</h3>
                      {!task.is_leaf && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                          父任务集成验收
                        </span>
                      )}
                      {latestSub?.status === "pre_approved" && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                          Agent 已预审通过 · 等待人类终审
                        </span>
                      )}
                    </div>
                    {task.goal_alignment && (
                      <p className="text-xs text-slate-500 mt-1">服务目标：{task.goal_alignment}</p>
                    )}
                  </div>
                  {canReview && (
                    <button
                      onClick={() => openReviewModal(task)}
                      className="px-4 py-2 text-xs font-medium rounded-lg bg-purple-600 text-white hover:bg-purple-700"
                    >
                      逐条核对验收清单
                    </button>
                  )}
                </div>

                {latestSub && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5 text-xs">
                    <div className="font-semibold text-slate-800">交付摘要：{latestSub.summary}</div>
                    {latestSub.waiver_reason && (
                      <div className="flex items-center gap-1.5 text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>含 PM 豁免越界：{latestSub.waiver_reason}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-3 text-slate-600">
                      {latestSub.git_branch && <span>分支：<code className="font-mono">{latestSub.git_branch}</code></span>}
                      {latestSub.git_commit_sha && <span>Commit：<code className="font-mono">{latestSub.git_commit_sha.slice(0, 10)}</code></span>}
                      {latestSub.pr_url && (
                        <a
                          href={latestSub.pr_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                        >
                          查看 PR <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    {latestSub.changed_scopes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-slate-500">改动清单：</span>
                        {latestSub.changed_scopes.map((s) => (
                          <span key={s} className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">
                            {s}
                          </span>
                        ))}
                      </div>
                    )}
                    {latestSub.deliverable_markdown && (
                      <pre className="rounded-lg bg-white border border-slate-200 p-3 whitespace-pre-wrap text-slate-800 max-h-48 overflow-y-auto">
                        {latestSub.deliverable_markdown}
                      </pre>
                    )}
                    {latestSub.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {latestSub.attachments.map((att, idx) => (
                          <a
                            key={idx}
                            href={`${getApiBase()}${att.url}`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2 py-1 rounded bg-white border border-slate-200 text-indigo-700 hover:underline"
                          >
                            📎 {att.filename}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* PM Waiver Modal */}
      {waiveTarget && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleWaive} className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">PM 特批豁免越界修改</h3>
            <p className="text-xs text-slate-600">
              越界路径：<span className="font-mono text-rose-700">{waiveTarget.out_of_bounds_scopes.join(", ")}</span>
              。确认此改动不会影响其他并行任务后，请填写豁免理由（永久写入审计日志）。
            </p>
            <textarea
              required
              rows={3}
              value={waiveReason}
              onChange={(e) => setWaiveReason(e.target.value)}
              placeholder="例如：该公共配置文件新增字段经核对无冲突，批准放行"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWaiveTarget(null)}
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 text-slate-600"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-sm rounded-lg bg-amber-600 text-white font-medium hover:bg-amber-700"
              >
                确认豁免并放行
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Review Checklist Modal */}
      {reviewTaskTarget && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 space-y-4 my-8">
            <h3 className="text-base font-bold text-slate-900">验收核对：{reviewTaskTarget.title}</h3>
            {reviewTaskTarget.acceptance_criteria.length === 0 ? (
              <p className="text-xs text-slate-500">该任务未配置明细验收条，可直接通过或打回。</p>
            ) : (
              <div className="space-y-3">
                {reviewTaskTarget.acceptance_criteria.map((c) => (
                  <div key={c.id} className="rounded-xl border border-slate-200 p-3 space-y-2 text-xs">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checklist[c.id]?.passed ?? false}
                        onChange={(e) =>
                          setChecklist((prev) => ({
                            ...prev,
                            [c.id]: { ...prev[c.id], passed: e.target.checked, note: prev[c.id]?.note || "" },
                          }))
                        }
                        className="mt-0.5 rounded text-emerald-600"
                      />
                      <div>
                        <span className="font-semibold text-slate-800">{c.description}</span>
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                          {c.type === "automated_evidence" ? "硬证据项" : "评审项"}
                        </span>
                        {c.required && <span className="ml-1 text-rose-600">*必过</span>}
                      </div>
                    </label>
                    <input
                      value={checklist[c.id]?.note || ""}
                      onChange={(e) =>
                        setChecklist((prev) => ({
                          ...prev,
                          [c.id]: { passed: prev[c.id]?.passed ?? true, note: e.target.value },
                        }))
                      }
                      placeholder="可选备注"
                      className="w-full rounded border border-slate-200 px-2.5 py-1 text-xs"
                    />
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">验收总评 / 打回修改意见</label>
              <textarea
                rows={2}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="填写验收意见（若打回请说明具体修改点）"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex justify-between items-center pt-2">
              <button
                type="button"
                onClick={() => setReviewTaskTarget(null)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 text-slate-600"
              >
                关闭
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleReviewSubmit("reject")}
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700"
                >
                  <XCircle className="w-4 h-4" />
                  打回重做
                </button>
                <button
                  type="button"
                  onClick={() => handleReviewSubmit("approve")}
                  className="inline-flex items-center gap-1 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  验收通过
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
