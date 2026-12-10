"use client";

import { useState } from "react";
import { Activity, AlertTriangle, Bot, CheckCircle2, FileCode2, Save, ShieldAlert, Target, Users } from "lucide-react";

import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { AuditLogItem, ProjectOverview } from "@/lib/types";

interface Props {
  overview: ProjectOverview;
  auditLogs: AuditLogItem[];
  onRefresh: () => Promise<void>;
}

export default function OverviewTab({ overview, auditLogs, onRefresh }: Props) {
  const { t, formatDateTime } = useI18n();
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
      setMsg(t("overview.savedMsg"));
      await onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("overview.saveFailed"));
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
            {t("overview.kpiCompletion")}
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{stats.completion_percent}%</div>
          <div className="text-xs text-slate-500 mt-1">
            {t("overview.kpiCompletionSub", { done: stats.done_tasks, total: stats.leaf_tasks })}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-indigo-600" />
            {t("overview.kpiActiveFlow")}
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {t("overview.kpiActiveFlowMain", {
              inProgress: stats.in_progress_tasks,
              inReview: stats.in_review_tasks,
            })}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {t("overview.kpiActiveFlowSub", {
              ready: stats.ready_tasks,
              blocked: stats.blocked_tasks,
              draft: stats.draft_tasks,
            })}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-sky-600" />
            {t("overview.kpiTeam")}
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {t("overview.kpiTeamMain", {
              members: overview.member_count,
              tokens: overview.active_agent_token_count,
            })}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {t("overview.kpiTeamSub", { contracts: overview.contract_count })}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <AlertTriangle className={`w-4 h-4 ${stats.open_conflicts > 0 ? "text-rose-600" : "text-slate-400"}`} />
            {t("overview.kpiConflicts")}
          </div>
          <div className={`text-2xl font-bold mt-1 ${stats.open_conflicts > 0 ? "text-rose-600" : "text-slate-900"}`}>
            {stats.open_conflicts}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {stats.open_conflicts > 0 ? t("overview.kpiConflictsHas") : t("overview.kpiConflictsNone")}
          </div>
        </div>
      </div>

      {/* North Star Goal & Constraints */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Target className="w-5 h-5 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900">{t("overview.sectionTitle")}</h2>
          </div>
          {canManage && !editing && (
            <button
              onClick={() => setEditing(true)}
              className="text-xs px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium"
            >
              {t("overview.editBtn")}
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
              <label className="block text-xs font-medium text-slate-600 mb-1">{t("overview.fieldGoal")}</label>
              <textarea
                required
                rows={2}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">{t("overview.fieldCriteria")}</label>
              <input
                value={successCriteria}
                onChange={(e) => setSuccessCriteria(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">{t("overview.fieldConstraints")}</label>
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
                <span>{t("overview.editPublishGate")}</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireHumanAccept}
                  onChange={(e) => setRequireHumanAccept(e.target.checked)}
                />
                <span>{t("overview.editAcceptGate")}</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={leaseAutoRelease}
                  onChange={(e) => setLeaseAutoRelease(e.target.checked)}
                />
                <span>{t("overview.editAutoRelease")}</span>
              </label>
              <div className="flex items-center gap-2">
                <span className="text-slate-600">{t("overview.editLeaseMinutes")}</span>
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
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                <Save className="w-4 h-4" />
                {saving ? t("common.saving") : t("overview.saveConfig")}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl bg-indigo-50/60 border border-indigo-100 p-4">
              <div className="text-xs font-semibold text-indigo-700 mb-1">{t("overview.northStarTitle")}</div>
              <p className="text-sm text-slate-900 whitespace-pre-wrap">{project.goal}</p>
              {project.success_criteria && (
                <div className="mt-2 pt-2 border-t border-indigo-100 text-xs text-slate-700">
                  <span className="font-semibold">{t("overview.finalCriteria")}</span>
                  {project.success_criteria}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl bg-amber-50/60 border border-amber-200/70 p-4">
                <div className="text-xs font-semibold text-amber-800 flex items-center gap-1.5 mb-2">
                  <ShieldAlert className="w-4 h-4" />
                  {t("overview.constraintsTitle")}
                </div>
                {project.constraints.length === 0 ? (
                  <p className="text-xs text-slate-500">{t("overview.noConstraints")}</p>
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
                  {t("overview.governanceTitle")}
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t("overview.publishGateLabel")}</span>
                  <span className="font-medium text-slate-800 text-right">
                    {project.settings?.require_human_task_publish
                      ? t("overview.publishGateHuman")
                      : t("overview.publishGateAgent")}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t("overview.acceptGateLabel")}</span>
                  <span className="font-medium text-slate-800 text-right">
                    {project.settings?.require_human_acceptance
                      ? t("overview.acceptGateHuman")
                      : t("overview.acceptGateAgent")}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t("overview.leasePolicyLabel")}</span>
                  <span className="font-medium text-slate-800 text-right">
                    {t("overview.leasePolicyMinutes", {
                      minutes: project.settings?.lease_timeout_minutes || 120,
                    })}{" "}
                    ·{" "}
                    {project.settings?.lease_auto_release
                      ? t("overview.leasePolicyAuto")
                      : t("overview.leasePolicyManual")}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Audit Timeline */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6">
        <h2 className="text-base font-bold text-slate-900 mb-4">{t("overview.auditTitle")}</h2>
        {auditLogs.length === 0 ? (
          <p className="text-sm text-slate-500">{t("overview.noAuditLogs")}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {auditLogs.slice(0, 25).map((log) => (
              <div key={log.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium text-slate-900">{log.actor_user_name || t("common.system")}</span>
                  {log.actor_agent_name ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                      <Bot className="w-3 h-3" />
                      {log.actor_agent_name}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-600">
                      {t("common.webUi")}
                    </span>
                  )}
                  <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700">{log.action}</span>
                  {Boolean(log.details?.title || log.details?.name || log.details?.reason) && (
                    <span className="text-slate-600 text-xs">
                      {String(log.details?.title || log.details?.name || log.details?.reason)}
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-400 shrink-0">{formatDateTime(log.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
