"use client";

import { useState } from "react";
import { Activity, AlertTriangle, Bot, CheckCircle2, FileCode2, Save, ShieldAlert, Target, Users } from "lucide-react";

import { apiFetch } from "@/lib/api";
import type { AuditLogItem, ProjectOverview } from "@/lib/types";

interface Props {
  overview: ProjectOverview;
  auditLogs: AuditLogItem[];
  onRefresh: () => Promise<void>;
}

export default function OverviewTab({ overview, auditLogs, onRefresh }: Props) {
  const { project, stats } = overview;
  const canManage = project.my_permissions.includes("project:manage");

  const [editing, setEditing] = useState(false);
  const [goal, setGoal] = useState(project.goal);
  const [successCriteria, setSuccessCriteria] = useState(project.success_criteria);
  const [constraintsText, setConstraintsText] = useState(project.constraints.join("\n"));
  const [requireHumanPublish, setRequireHumanPublish] = useState(
    Boolean(project.settings?.require_human_task_publish)
  );
  const [requireHumanAccept, setRequireHumanAccept] = useState(
    Boolean(project.settings?.require_human_acceptance)
  );
  const [leaseAutoRelease, setLeaseAutoRelease] = useState(Boolean(project.settings?.lease_auto_release));
  const [leaseMinutes, setLeaseMinutes] = useState(Number(project.settings?.lease_timeout_minutes || 120));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg("");
    try {
      await apiFetch(`/api/v1/projects/${project.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          goal,
          success_criteria: successCriteria,
          constraints: constraintsText
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
          settings: {
            require_human_task_publish: requireHumanPublish,
            require_human_acceptance: requireHumanAccept,
            lease_timeout_minutes: leaseMinutes,
            lease_auto_release: leaseAutoRelease,
          },
        }),
      });
      setEditing(false);
      setMsg("项目总目标与门禁规则已更新");
      await onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            总目标完成度
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{stats.completion_percent}%</div>
          <div className="text-xs text-slate-500 mt-1">
            叶子任务已完成 {stats.done_tasks} / 共 {stats.leaf_tasks} 个执行单元
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-indigo-600" />
            活跃任务流转
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {stats.in_progress_tasks} 进行中 · {stats.in_review_tasks} 待验收
          </div>
          <div className="text-xs text-slate-500 mt-1">
            可认领 {stats.ready_tasks} · 等待前置 {stats.blocked_tasks} · 草稿 {stats.draft_tasks}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-sky-600" />
            团队与接入 Agent
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {overview.member_count} 人 · {overview.active_agent_token_count} 工牌
          </div>
          <div className="text-xs text-slate-500 mt-1">公共图纸（契约）{overview.contract_count} 份</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <AlertTriangle className={`w-4 h-4 ${stats.open_conflicts > 0 ? "text-rose-600" : "text-slate-400"}`} />
            未解决冲突告警
          </div>
          <div className={`text-2xl font-bold mt-1 ${stats.open_conflicts > 0 ? "text-rose-600" : "text-slate-900"}`}>
            {stats.open_conflicts}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {stats.open_conflicts > 0 ? "请前往「图纸与冲突」或「验收工作台」处理" : "当前所有领地与依赖均无冲突"}
          </div>
        </div>
      </div>

      {/* North Star Goal & Constraints */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Target className="w-5 h-5 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900">项目总目标、全局红线与审批门禁</h2>
          </div>
          {canManage && !editing && (
            <button
              onClick={() => setEditing(true)}
              className="text-xs px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium"
            >
              编辑总目标与规则
            </button>
          )}
        </div>

        {msg && (
          <div className="mb-4 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
            {msg}
          </div>
        )}

        {editing ? (
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">项目总目标</label>
              <textarea
                required
                rows={2}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">总目标成功标准</label>
              <input
                value={successCriteria}
                onChange={(e) => setSuccessCriteria(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">全局红线（每行一条）</label>
              <textarea
                rows={3}
                value={constraintsText}
                onChange={(e) => setConstraintsText(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 rounded-xl p-4 border border-slate-200 text-sm">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireHumanPublish}
                  onChange={(e) => setRequireHumanPublish(e.target.checked)}
                />
                <span>任务发布必须由人类终审</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireHumanAccept}
                  onChange={(e) => setRequireHumanAccept(e.target.checked)}
                />
                <span>最终验收必须由人类确认</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={leaseAutoRelease}
                  onChange={(e) => setLeaseAutoRelease(e.target.checked)}
                />
                <span>任务锁超时自动释放（不勾则告警 PM 手动解）</span>
              </label>
              <div className="flex items-center gap-2">
                <span className="text-slate-600">租约超时（分钟）：</span>
                <input
                  type="number"
                  min={5}
                  max={10080}
                  value={leaseMinutes}
                  onChange={(e) => setLeaseMinutes(Number(e.target.value))}
                  className="w-24 rounded border border-slate-300 px-2 py-1 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 text-slate-600"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                <Save className="w-4 h-4" />
                {saving ? "保存中..." : "保存配置"}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl bg-indigo-50/60 border border-indigo-100 p-4">
              <div className="text-xs font-semibold text-indigo-700 mb-1">项目总目标（North Star）</div>
              <p className="text-sm text-slate-900 whitespace-pre-wrap">{project.goal}</p>
              {project.success_criteria && (
                <div className="mt-2 pt-2 border-t border-indigo-100 text-xs text-slate-700">
                  <span className="font-semibold">最终成功标准：</span>
                  {project.success_criteria}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl bg-amber-50/60 border border-amber-200/70 p-4">
                <div className="text-xs font-semibold text-amber-800 flex items-center gap-1.5 mb-2">
                  <ShieldAlert className="w-4 h-4" />
                  全局红线 / 共同约束
                </div>
                {project.constraints.length === 0 ? (
                  <p className="text-xs text-slate-500">尚未设置全局红线</p>
                ) : (
                  <ul className="list-disc pl-4 space-y-1 text-xs text-slate-800">
                    {project.constraints.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs space-y-2">
                <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                  <FileCode2 className="w-4 h-4 text-slate-500" />
                  当前治理与门禁策略
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">任务发布门禁</span>
                  <span className="font-medium text-slate-800">
                    {project.settings?.require_human_task_publish ? "必须人类网页终审" : "允许 PM 的 Agent 直接发布"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">最终验收门禁</span>
                  <span className="font-medium text-slate-800">
                    {project.settings?.require_human_acceptance ? "必须人类最终签收" : "允许验收 Agent 直接通过"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">任务锁超时策略</span>
                  <span className="font-medium text-slate-800">
                    {project.settings?.lease_timeout_minutes || 120} 分钟 ·{" "}
                    {project.settings?.lease_auto_release ? "超时自动释放" : "告警由 PM 解锁"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Audit Timeline */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6">
        <h2 className="text-base font-bold text-slate-900 mb-4">全链路协作动态与操作留痕</h2>
        {auditLogs.length === 0 ? (
          <p className="text-sm text-slate-500">暂无操作记录</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {auditLogs.slice(0, 25).map((log) => (
              <div key={log.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium text-slate-900">{log.actor_user_name || "系统"}</span>
                  {log.actor_agent_name ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                      <Bot className="w-3 h-3" />
                      {log.actor_agent_name}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-600">本人网页操作</span>
                  )}
                  <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700">{log.action}</span>
                  {Boolean(log.details?.title || log.details?.name || log.details?.reason) && (
                    <span className="text-slate-600 text-xs">
                      {String(log.details?.title || log.details?.name || log.details?.reason)}
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-400 shrink-0">
                  {new Date(log.created_at).toLocaleString("zh-CN")}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
