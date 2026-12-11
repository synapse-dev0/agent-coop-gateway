"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileCheck2,
  FileText,
  Info,
  Loader2,
  Lock,
  Pencil,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Target,
  Users,
  X,
} from "lucide-react";

import { SimpleMarkdownView } from "@/components/SimpleMarkdown";
import { apiFetch } from "@/lib/api";
import { type Locale, useI18n } from "@/lib/i18n";
import { MESSAGES, type TranslationKey } from "@/lib/messages";
import type {
  AgentToken,
  AuditLogItem,
  ConflictRecord,
  Member,
  ProjectOverview,
  ProjectReportResponse,
  Submission,
  TaskItem,
} from "@/lib/types";

interface Props {
  overview: ProjectOverview;
  auditLogs: AuditLogItem[];
  tasks?: TaskItem[];
  conflicts?: ConflictRecord[];
  submissions?: Submission[];
  tokens?: AgentToken[];
  members?: Member[];
  onSelectTab?: (tab: string, subTab?: string) => void;
  onRefresh: () => Promise<void>;
}

export default function OverviewTab({
  overview,
  auditLogs,
  tasks = [],
  conflicts = [],
  submissions = [],
  members = [],
  onSelectTab,
  onRefresh,
}: Props) {
  const { locale, t, formatDateTime, getStatusMeta } = useI18n();
  const { project, stats } = overview;
  const canManage = project.my_permissions.includes("project:manage");

  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description || "");
  const [goal, setGoal] = useState(project.goal);
  const [successCriteria, setSuccessCriteria] = useState(project.success_criteria);
  const [constraintsText, setConstraintsText] = useState(project.constraints.join("\n"));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  const [bottomTab, setBottomTab] = useState<"activity" | "ownership">("activity");
  const [showAllLogs, setShowAllLogs] = useState(false);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportLang, setReportLang] = useState<Locale>(locale);
  const [reportData, setReportData] = useState<ProjectReportResponse | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState("");
  const [reportCopied, setReportCopied] = useState(false);
  const [previewMode, setPreviewMode] = useState<"rendered" | "raw">("rendered");

  useEffect(() => {
    if (!editing) {
      setName(project.name);
      setDescription(project.description || "");
      setGoal(project.goal);
      setSuccessCriteria(project.success_criteria);
      setConstraintsText(project.constraints.join("\n"));
    }
  }, [project, editing]);

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );

  const conflictTaskIds = useMemo(() => {
    const ids = new Set<string>();
    for (const cf of conflicts) {
      if (cf.resolution_status === "open" || cf.resolution_status === "blocked") {
        if (cf.task_id) ids.add(cf.task_id);
        if (cf.related_task_id) ids.add(cf.related_task_id);
      }
    }
    return ids;
  }, [conflicts]);

  const scopeBlockedCount = useMemo(
    () => submissions.filter((s) => s.status === "scope_blocked").length,
    [submissions]
  );

  const expiredLeaseCount = useMemo(
    () => tasks.filter((tItem) => tItem.is_lease_expired).length,
    [tasks]
  );

  const territoryTasks = useMemo(() => {
    const order: Record<TaskItem["status"], number> = {
      in_progress: 0,
      rejected: 1,
      in_review: 2,
      blocked: 3,
      ready: 4,
      draft: 5,
      done: 6,
    };
    return tasks
      .filter((tItem) => tItem.status !== "done" && tItem.exclusive_scopes.length > 0)
      .sort((a, b) => order[a.status] - order[b.status]);
  }, [tasks]);

  const actionItems = useMemo(() => {
    const items: {
      id: string;
      tone: "rose" | "amber";
      title: string;
      desc: string;
      tab: string;
      subTab?: string;
      icon: React.ReactNode;
    }[] = [];

    if (stats.open_conflicts > 0) {
      items.push({
        id: "conflicts",
        tone: "rose",
        title: t("overview.actionConflictsTitle", { count: stats.open_conflicts }),
        desc: t("overview.actionConflictsDesc"),
        tab: "contracts",
        subTab: "conflicts",
        icon: <AlertTriangle className="w-4 h-4 text-rose-600" />,
      });
    }
    if (scopeBlockedCount > 0) {
      items.push({
        id: "scope-blocked",
        tone: "rose",
        title: t("overview.actionScopeBlockedTitle", { count: scopeBlockedCount }),
        desc: t("overview.actionScopeBlockedDesc"),
        tab: "reviews",
        subTab: "blocked",
        icon: <ShieldAlert className="w-4 h-4 text-rose-600" />,
      });
    }
    if (stats.in_review_tasks > 0) {
      items.push({
        id: "pending-review",
        tone: "amber",
        title: t("overview.actionPendingReviewTitle", { count: stats.in_review_tasks }),
        desc: t("overview.actionPendingReviewDesc"),
        tab: "reviews",
        subTab: "pending",
        icon: <FileCheck2 className="w-4 h-4 text-amber-600" />,
      });
    }
    if (expiredLeaseCount > 0) {
      items.push({
        id: "lease-expired",
        tone: "amber",
        title: t("overview.actionLeaseExpiredTitle", { count: expiredLeaseCount }),
        desc: t("overview.actionLeaseExpiredDesc"),
        tab: "tasks",
        icon: <Clock className="w-4 h-4 text-amber-600" />,
      });
    }
    return items;
  }, [stats.open_conflicts, stats.in_review_tasks, scopeBlockedCount, expiredLeaseCount, t]);

  function tReport(key: TranslationKey, params?: Record<string, string | number>): string {
    const template = MESSAGES[reportLang][key] ?? MESSAGES.zh[key];
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (_, name: string) =>
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : `{${name}}`
    );
  }

  function formatReportDateTime(value: string | null | undefined): string {
    if (!value) return "-";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString(reportLang === "en" ? "en-US" : "zh-CN", {
      hour12: false,
    });
  }

  async function fetchReport(targetLang: Locale) {
    setReportLoading(true);
    setReportError("");
    try {
      const data = await apiFetch<ProjectReportResponse>(
        `/api/v1/projects/${project.id}/report?format=json&lang=${targetLang}`
      );
      setReportData(data);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : MESSAGES[targetLang]["report.loadFailed"]);
    } finally {
      setReportLoading(false);
    }
  }

  function handleOpenReport() {
    const initialLang = locale;
    setReportLang(initialLang);
    setReportCopied(false);
    setReportOpen(true);
    fetchReport(initialLang);
  }

  function handleSwitchReportLang(nextLang: Locale) {
    setReportLang(nextLang);
    setReportCopied(false);
    fetchReport(nextLang);
  }

  async function handleCopyMarkdown() {
    if (!reportData?.markdown) return;
    try {
      await navigator.clipboard.writeText(reportData.markdown);
      setReportCopied(true);
      setTimeout(() => setReportCopied(false), 2000);
    } catch {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = reportData.markdown;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
        setReportCopied(true);
        setTimeout(() => setReportCopied(false), 2000);
      } catch {
        setReportError(tReport("report.copyFailed"));
      }
    }
  }

  function handleDownloadMarkdown() {
    if (!reportData?.markdown) return;
    const filename =
      reportData.filename ||
      `${project.name.replace(/[^a-zA-Z0-9_-]+/g, "-")}-report-${reportData.lang}.md`;
    const blob = new Blob([reportData.markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  useEffect(() => {
    if (!reportOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setReportOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [reportOpen]);

  function startEditing() {
    setName(project.name);
    setDescription(project.description || "");
    setGoal(project.goal);
    setSuccessCriteria(project.success_criteria);
    setConstraintsText(project.constraints.join("\n"));
    setMsg("");
    setEditing(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg("");
    try {
      await apiFetch(`/api/v1/projects/${project.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          goal: goal.trim(),
          success_criteria: successCriteria.trim(),
          constraints: constraintsText
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      setEditing(false);
      setMsg(t("overview.savedProjectMsg"));
      await onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("overview.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const visibleLogs = showAllLogs ? auditLogs : auditLogs.slice(0, 8);

  return (
    <div className="space-y-6">
      {/* 1. Project Introduction & Goal Hero Card */}
      <section className="bg-white rounded-xl border border-zinc-200 p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-zinc-950 break-words">{project.name}</h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleOpenReport}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 font-medium transition"
            >
              <FileText className="w-3.5 h-3.5 text-zinc-600" />
              {t("report.exportBtn")}
            </button>
            {canManage && !editing && (
              <button
                type="button"
                onClick={startEditing}
                className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 font-medium transition"
              >
                <Pencil className="w-3.5 h-3.5 text-zinc-600" />
                {t("overview.editProjectBtn")}
              </button>
            )}
          </div>
        </div>

        {msg && (
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
            {msg}
          </div>
        )}

        {editing ? (
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("overview.fieldName")}</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  {t("overview.fieldCriteria")}
                </label>
                <input
                  value={successCriteria}
                  onChange={(e) => setSuccessCriteria(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                {t("overview.fieldDescription")}
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t("overview.fieldDescriptionPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("overview.fieldGoal")}</label>
              <textarea
                required
                rows={2}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                {t("overview.fieldConstraints")}
              </label>
              <textarea
                rows={3}
                value={constraintsText}
                onChange={(e) => setConstraintsText(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-3.5 py-1.5 text-xs rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs rounded-lg bg-zinc-900 text-white font-medium hover:bg-zinc-800 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? t("common.saving") : t("common.save")}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            {/* Project Introduction */}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-zinc-500 flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-zinc-500" />
                {t("overview.aboutTitle")}
              </div>
              {project.description?.trim() ? (
                <p className="text-sm text-zinc-700 whitespace-pre-wrap leading-relaxed">
                  {project.description}
                </p>
              ) : (
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {canManage ? t("overview.aboutEmptyManager") : t("overview.aboutEmptyMember")}
                </p>
              )}
            </div>

            {/* Main Goal + Completion Criteria + Constraints */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 rounded-lg bg-zinc-50/90 border border-zinc-200 border-l-4 border-l-zinc-900 p-4">
                <div className="text-xs font-semibold text-zinc-600 flex items-center gap-1.5 mb-1.5">
                  <Target className="w-3.5 h-3.5 text-zinc-800" />
                  {t("overview.northStarTitle")}
                </div>
                <p className="text-sm text-zinc-950 whitespace-pre-wrap leading-relaxed">{project.goal}</p>
                {project.success_criteria && (
                  <div className="mt-2.5 pt-2.5 border-t border-zinc-200/80 text-xs text-zinc-600 leading-relaxed">
                    <span className="font-semibold text-zinc-800">{t("overview.finalCriteria")}</span>
                    {project.success_criteria}
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 rounded-lg bg-zinc-50/60 border border-zinc-200 p-4">
                <div className="text-xs font-semibold text-zinc-900 flex items-center gap-1.5 mb-2">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                  {t("overview.constraintsTitle")}
                </div>
                {project.constraints.length === 0 ? (
                  <p className="text-xs text-zinc-500">{t("overview.noConstraints")}</p>
                ) : (
                  <ul className="space-y-1.5 text-xs text-zinc-700">
                    {project.constraints.map((c, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
                        <span className="leading-relaxed">{c}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* 4-Stat Interactive Summary Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <button
                type="button"
                onClick={() => onSelectTab?.("tasks")}
                className="text-left rounded-lg border border-zinc-200 bg-zinc-50/70 hover:bg-white hover:border-zinc-300 px-3.5 py-2.5 transition group"
              >
                <div className="text-[11px] font-medium text-zinc-500">{t("overview.statProgress")}</div>
                <div className="flex items-baseline justify-between gap-2 mt-1">
                  <span className="text-base font-semibold text-zinc-950 tabular-nums">
                    {stats.completion_percent}%
                  </span>
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    {stats.done_tasks}/{stats.leaf_tasks}
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onSelectTab?.(stats.in_review_tasks > 0 ? "reviews" : "tasks")}
                className="text-left rounded-lg border border-zinc-200 bg-zinc-50/70 hover:bg-white hover:border-zinc-300 px-3.5 py-2.5 transition group"
              >
                <div className="text-[11px] font-medium text-zinc-500">{t("overview.statActive")}</div>
                <div className="text-xs font-semibold text-zinc-900 mt-1.5 truncate tabular-nums">
                  {t("overview.kpiActiveFlowMain", {
                    inProgress: stats.in_progress_tasks,
                    inReview: stats.in_review_tasks,
                  })}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onSelectTab?.("team")}
                className="text-left rounded-lg border border-zinc-200 bg-zinc-50/70 hover:bg-white hover:border-zinc-300 px-3.5 py-2.5 transition group"
              >
                <div className="text-[11px] font-medium text-zinc-500">{t("overview.statTeam")}</div>
                <div className="text-xs font-semibold text-zinc-900 mt-1.5 truncate tabular-nums">
                  {t("overview.kpiTeamMain", {
                    members: overview.member_count,
                    tokens: overview.active_agent_token_count,
                  })}
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  onSelectTab?.("contracts", stats.open_conflicts > 0 ? "conflicts" : "guides")
                }
                className={`text-left rounded-lg border px-3.5 py-2.5 transition group ${
                  stats.open_conflicts > 0
                    ? "border-rose-200 bg-rose-50/60 hover:bg-rose-50"
                    : "border-zinc-200 bg-zinc-50/70 hover:bg-white hover:border-zinc-300"
                }`}
              >
                <div className="text-[11px] font-medium text-zinc-500 flex items-center justify-between gap-1">
                  <span>{t("overview.statGuides")}</span>
                  {stats.open_conflicts > 0 && (
                    <span className="h-2 w-2 rounded-full bg-rose-500 shrink-0" />
                  )}
                </div>
                <div
                  className={`text-xs font-semibold mt-1.5 truncate tabular-nums ${
                    stats.open_conflicts > 0 ? "text-rose-700" : "text-zinc-900"
                  }`}
                >
                  {stats.open_conflicts > 0
                    ? t("overview.actionConflictsTitle", { count: stats.open_conflicts })
                    : t("overview.kpiTeamSub", { contracts: overview.contract_count })}
                </div>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Action Required Strip */}
      {actionItems.length === 0 ? (
        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-4 py-3 flex items-center gap-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{t("overview.actionAllClear")}</span>
        </div>
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {actionItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab?.(item.tab, item.subTab)}
              className={`group text-left rounded-xl border bg-white p-4 transition flex items-start justify-between gap-3 border-l-4 ${
                item.tone === "rose"
                  ? "border-zinc-200 border-l-rose-500 hover:border-rose-300"
                  : "border-zinc-200 border-l-amber-500 hover:border-amber-300"
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="mt-0.5 shrink-0">{item.icon}</div>
                <div className="min-w-0 space-y-1">
                  <div className="text-xs font-semibold text-zinc-950">{item.title}</div>
                  <p className="text-xs text-zinc-600 leading-relaxed">{item.desc}</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-zinc-700 group-hover:text-zinc-950 shrink-0 mt-0.5">
                <span className="hidden sm:inline">{t("overview.actionGoHandle")}</span>
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </span>
            </button>
          ))}
        </section>
      )}

      {/* 3. Unified Tabbed Activity & Ownership Panel */}
      <section className="bg-white rounded-xl border border-zinc-200 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-zinc-100">
          <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setBottomTab("activity")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition ${
                bottomTab === "activity"
                  ? "bg-white text-zinc-950 shadow-2xs"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{t("overview.tabActivity")}</span>
              <span className="text-[11px] font-mono text-zinc-400 tabular-nums">{auditLogs.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setBottomTab("ownership")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition ${
                bottomTab === "ownership"
                  ? "bg-white text-zinc-950 shadow-2xs"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{t("overview.tabOwnership")}</span>
              <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                {territoryTasks.length}
              </span>
            </button>
          </div>

          {bottomTab === "ownership" && (
            <button
              type="button"
              onClick={() => onSelectTab?.("tasks")}
              className="text-xs font-medium text-zinc-700 hover:text-zinc-950 px-2.5 py-1 rounded-md border border-zinc-200 hover:bg-zinc-50 transition"
            >
              {t("overview.territoryViewTasks")}
            </button>
          )}
        </div>

        {bottomTab === "activity" ? (
          auditLogs.length === 0 ? (
            <p className="text-xs text-zinc-500 py-4">{t("overview.noAuditLogs")}</p>
          ) : (
            <div className="space-y-3">
              <div className="divide-y divide-zinc-100">
                {visibleLogs.map((log) => (
                  <div
                    key={log.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span className="font-medium text-zinc-950">
                        {log.actor_user_name || t("common.system")}
                      </span>
                      {log.actor_agent_name ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md bg-zinc-900 text-zinc-100 font-medium">
                          <Bot className="w-3 h-3 text-emerald-400" />
                          {log.actor_agent_name}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 text-[11px] rounded-md bg-zinc-100 border border-zinc-200 text-zinc-600">
                          {t("common.webUi")}
                        </span>
                      )}
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-zinc-100 text-zinc-800 border border-zinc-200/70">
                        {log.action}
                      </span>
                      {Boolean(log.details?.title || log.details?.name || log.details?.reason) && (
                        <span className="text-zinc-600 truncate max-w-md">
                          {String(log.details?.title || log.details?.name || log.details?.reason)}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-zinc-400 tabular-nums shrink-0">
                      {formatDateTime(log.created_at)}
                    </span>
                  </div>
                ))}
              </div>
              {auditLogs.length > 8 && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAllLogs((prev) => !prev)}
                    className="text-xs font-medium text-zinc-600 hover:text-zinc-950 transition"
                  >
                    {showAllLogs
                      ? t("overview.showLessActivity")
                      : t("overview.showAllActivity", { count: auditLogs.length })}
                  </button>
                </div>
              )}
            </div>
          )
        ) : territoryTasks.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">{t("overview.territoryEmpty")}</div>
        ) : (
          <div className="divide-y divide-zinc-100">
            {territoryTasks.slice(0, 10).map((tItem) => {
              const statusMeta = getStatusMeta(tItem.status);
              const assignee = tItem.claimed_by_user_id
                ? memberMap.get(tItem.claimed_by_user_id) || t("common.member")
                : null;
              const hasConflict = conflictTaskIds.has(tItem.id);

              return (
                <div
                  key={tItem.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {tItem.exclusive_scopes.map((scope) => (
                        <code key={scope} className="scope-chip">
                          {scope}
                        </code>
                      ))}
                      {hasConflict && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-50 text-rose-700 border border-rose-200">
                          <AlertTriangle className="w-3 h-3" />
                          {t("dag.conflictBadge")}
                        </span>
                      )}
                      {tItem.is_lease_expired && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                          {t("overview.territoryLeaseExpired")}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-medium text-zinc-800 truncate">{tItem.title}</div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium ${statusMeta.color}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotColor}`} />
                      {statusMeta.label}
                    </span>
                    <span className="text-zinc-500 min-w-[4.5rem] text-right truncate">
                      {assignee ?? t("overview.territoryUnclaimed")}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Retrospective Report Modal */}
      {reportOpen && (
        <div
          className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setReportOpen(false);
            }
          }}
        >
          <div className="bg-white rounded-xl shadow-2xl border border-zinc-200 max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3 bg-zinc-50/70">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-zinc-900 shrink-0" />
                  <h3 className="text-sm font-semibold text-zinc-950 truncate">
                    {tReport("report.modalTitle")} · {project.name}
                  </h3>
                </div>
                <p className="text-xs text-zinc-500 mt-0.5">{tReport("report.modalSubtitle")}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-white p-0.5 text-xs font-medium">
                  <span className="px-2 text-zinc-500">{tReport("report.langLabel")}</span>
                  <button
                    type="button"
                    onClick={() => handleSwitchReportLang("zh")}
                    disabled={reportLoading}
                    className={`px-2.5 py-1 rounded-md transition ${
                      reportLang === "zh"
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    {tReport("report.langZh")}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchReportLang("en")}
                    disabled={reportLoading}
                    className={`px-2.5 py-1 rounded-md transition ${
                      reportLang === "en"
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    {tReport("report.langEn")}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => fetchReport(reportLang)}
                  disabled={reportLoading}
                  title={tReport("common.refresh")}
                  className="p-2 rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${reportLoading ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  title={tReport("common.close")}
                  className="p-2 rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {reportLoading && !reportData ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-500 text-xs">
                  <Loader2 className="w-5 h-5 animate-spin text-zinc-900" />
                  <span>{tReport("report.loading")}</span>
                </div>
              ) : reportError ? (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 flex items-center justify-between gap-3 text-xs text-rose-700">
                  <span>{reportError}</span>
                  <button
                    type="button"
                    onClick={() => fetchReport(reportLang)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-xs font-medium text-rose-700 hover:bg-rose-100"
                  >
                    {tReport("common.retry")}
                  </button>
                </div>
              ) : reportData ? (
                <>
                  {/* Meta & Actions Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-zinc-500">
                      {tReport("report.generatedAt", { time: formatReportDateTime(reportData.generated_at) })}
                      {reportData.filename && (
                        <span className="ml-2 font-mono text-zinc-700 bg-zinc-100 border border-zinc-200 px-2 py-0.5 rounded">
                          {reportData.filename}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyMarkdown}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition"
                      >
                        {reportCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span className="text-emerald-700">{tReport("report.copiedMarkdown")}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>{tReport("report.copyMarkdown")}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadMarkdown}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition shadow-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{tReport("report.downloadMd")}</span>
                      </button>
                    </div>
                  </div>

                  {/* Summary Stats Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-2">
                      <div className="text-xs font-medium text-zinc-500 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        {tReport("report.statsCompletion")}
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-semibold text-zinc-950 tabular-nums">
                          {reportData.summary_stats.completion_percent}%
                        </span>
                        <span className="text-xs text-zinc-500 tabular-nums">
                          {tReport("report.statsCompletionDetail", {
                            done: reportData.summary_stats.done_tasks,
                            leaf: reportData.summary_stats.leaf_tasks,
                            total: reportData.summary_stats.total_tasks,
                          })}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-zinc-200 overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full"
                          style={{ width: `${reportData.summary_stats.completion_percent}%` }}
                        />
                      </div>
                      <div className="text-xs text-zinc-600 tabular-nums">
                        {tReport("report.statsInFlow", {
                          inProgress: reportData.summary_stats.in_progress_tasks,
                          inReview: reportData.summary_stats.in_review_tasks,
                          blocked: reportData.summary_stats.blocked_tasks,
                        })}
                      </div>
                    </div>

                    <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-2">
                      <div className="text-xs font-medium text-zinc-500 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-600" />
                        {tReport("report.statsVerification")}
                      </div>
                      <div className="text-lg font-semibold text-zinc-950 tabular-nums">
                        {tReport("report.statsTotalSubmissions", {
                          total: reportData.summary_stats.total_submissions,
                        })}
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium tabular-nums">
                          {tReport("report.statsCliVerified", {
                            count: reportData.summary_stats.cli_verified_submissions,
                          })}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 font-medium tabular-nums">
                          {tReport("report.statsCiVerified", {
                            count: reportData.summary_stats.ci_verified_submissions,
                          })}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-700 border border-zinc-200 font-medium tabular-nums">
                          {tReport("report.statsSelfReported", {
                            count: reportData.summary_stats.self_reported_submissions,
                          })}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-2">
                      <div className="text-xs font-medium text-zinc-500 flex items-center gap-1.5">
                        <AlertTriangle
                          className={`w-4 h-4 ${
                            reportData.summary_stats.open_conflicts > 0 ||
                            reportData.summary_stats.unresolved_blockers > 0
                              ? "text-amber-600"
                              : "text-zinc-400"
                          }`}
                        />
                        {tReport("report.statsConflicts")}
                      </div>
                      <div className="text-sm font-semibold text-zinc-950 tabular-nums">
                        {tReport("report.statsConflictsDetail", {
                          total: reportData.summary_stats.total_conflicts,
                          open: reportData.summary_stats.open_conflicts,
                          waived: reportData.summary_stats.waived_conflicts,
                        })}
                      </div>
                      <div className="text-xs text-zinc-600 tabular-nums">
                        {tReport("report.statsCommentsDetail", {
                          comments: reportData.summary_stats.total_comments,
                          blockers: reportData.summary_stats.unresolved_blockers,
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Contributors Table */}
                  <div className="rounded-xl border border-zinc-200 overflow-hidden">
                    <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-200 flex items-center gap-2">
                      <Users className="w-4 h-4 text-zinc-700" />
                      <h4 className="text-xs font-semibold text-zinc-950">
                        {tReport("report.contributorsTitle")}
                      </h4>
                    </div>
                    {reportData.contributors.length === 0 ? (
                      <div className="p-4 text-xs text-zinc-500">{tReport("report.contributorsEmpty")}</div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-zinc-50/70 text-zinc-600 border-b border-zinc-200">
                            <tr>
                              <th className="px-4 py-2.5 font-semibold">{tReport("report.colContributor")}</th>
                              <th className="px-4 py-2.5 font-semibold">{tReport("report.colAgents")}</th>
                              <th className="px-4 py-2.5 font-semibold text-right">
                                {tReport("report.colCompleted")}
                              </th>
                              <th className="px-4 py-2.5 font-semibold text-right">
                                {tReport("report.colSubmissions")}
                              </th>
                              <th className="px-4 py-2.5 font-semibold text-right">
                                {tReport("report.colReviews")}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100">
                            {reportData.contributors.map((contrib) => (
                              <tr key={contrib.user_id} className="hover:bg-zinc-50/60">
                                <td className="px-4 py-2.5 font-medium text-zinc-950 whitespace-nowrap">
                                  {contrib.display_name}
                                </td>
                                <td className="px-4 py-2.5">
                                  {contrib.agent_names.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {contrib.agent_names.map((agentName) => (
                                        <span
                                          key={agentName}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-800 border border-zinc-200 text-[11px]"
                                        >
                                          <Bot className="w-3 h-3" />
                                          {agentName}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-zinc-400">{tReport("report.noAgents")}</span>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-right font-semibold text-emerald-700 tabular-nums">
                                  {contrib.tasks_completed}
                                </td>
                                <td className="px-4 py-2.5 text-right text-zinc-700 tabular-nums">
                                  {contrib.submissions_count}
                                </td>
                                <td className="px-4 py-2.5 text-right text-zinc-700 tabular-nums">
                                  {contrib.reviews_count}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Full Markdown Preview */}
                  <div className="rounded-xl border border-zinc-200 overflow-hidden">
                    <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-zinc-950">
                        {tReport("report.markdownPreviewTitle")}
                      </h4>
                      <div className="inline-flex items-center rounded-lg bg-zinc-200/70 p-0.5 text-xs font-medium">
                        <button
                          type="button"
                          onClick={() => setPreviewMode("rendered")}
                          className={`px-2.5 py-1 rounded-md transition ${
                            previewMode === "rendered"
                              ? "bg-white text-zinc-950 shadow-xs"
                              : "text-zinc-600 hover:text-zinc-900"
                          }`}
                        >
                          {tReport("report.previewModeRendered")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewMode("raw")}
                          className={`px-2.5 py-1 rounded-md transition ${
                            previewMode === "raw"
                              ? "bg-white text-zinc-950 shadow-xs"
                              : "text-zinc-600 hover:text-zinc-900"
                          }`}
                        >
                          {tReport("report.previewModeRaw")}
                        </button>
                      </div>
                    </div>
                    <div className="p-5 bg-white max-h-[420px] overflow-y-auto">
                      {previewMode === "rendered" ? (
                        <SimpleMarkdownView markdown={reportData.markdown} />
                      ) : (
                        <pre className="text-xs font-mono text-zinc-800 whitespace-pre-wrap leading-relaxed">
                          {reportData.markdown}
                        </pre>
                      )}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
