"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileText,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Target,
  Users,
  X,
} from "lucide-react";

import SemanticAuditorCard from "@/components/SemanticAuditorCard";
import { apiFetch } from "@/lib/api";
import { type Locale, useI18n } from "@/lib/i18n";
import { MESSAGES, type TranslationKey } from "@/lib/messages";
import type { AuditLogItem, ProjectOverview, ProjectReportResponse } from "@/lib/types";

interface Props {
  overview: ProjectOverview;
  auditLogs: AuditLogItem[];
  onRefresh: () => Promise<void>;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("`") && token.endsWith("`") && token.length >= 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-100 text-indigo-700 font-mono text-[12px]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith("**") && token.endsWith("**") && token.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={idx}>{token}</Fragment>;
  });
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = parseTableRow(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

function SimpleMarkdownView({ markdown }: { markdown: string }) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="rounded-xl bg-slate-900 text-slate-100 p-3.5 text-xs font-mono overflow-x-auto leading-relaxed"
        >
          {codeLines.join("\n")}
        </pre>
      );
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-slate-200 my-3" />);
      i += 1;
      continue;
    }

    if (trimmed.startsWith("### ")) {
      blocks.push(
        <h3 key={`h3-${i}`} className="text-sm font-bold text-slate-900 pt-2">
          {renderInlineMarkdown(trimmed.slice(4))}
        </h3>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith("## ")) {
      blocks.push(
        <h2
          key={`h2-${i}`}
          className="text-base font-bold text-slate-900 pt-3 pb-1 border-b border-slate-200"
        >
          {renderInlineMarkdown(trimmed.slice(3))}
        </h2>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith("# ")) {
      blocks.push(
        <h1 key={`h1-${i}`} className="text-lg font-bold text-slate-900 pb-1">
          {renderInlineMarkdown(trimmed.slice(2))}
        </h1>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`quote-${i}`}
          className="border-l-4 border-indigo-300 bg-indigo-50/50 pl-3.5 py-2 pr-3 rounded-r-lg text-xs text-slate-700 space-y-1"
        >
          {quoteLines.map((q, qIdx) => (
            <p key={qIdx}>{renderInlineMarkdown(q)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = parseTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`table-${i}`} className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
              <tr>
                {headers.map((header, hIdx) => (
                  <th key={hIdx} className="px-3 py-2 whitespace-nowrap">
                    {renderInlineMarkdown(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-50/70">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-slate-700">
                      {renderInlineMarkdown(row[cIdx] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (/^[-*] /.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*] /.test(lines[i].trim())) {
        items.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1 text-xs text-slate-700">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\. /.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\. /.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\. /, ""));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1 text-xs text-slate-700">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith("> ") &&
      !lines[i].trim().startsWith("```") &&
      !/^[-*] /.test(lines[i].trim()) &&
      !/^\d+\. /.test(lines[i].trim()) &&
      !/^---+$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="text-xs text-slate-700 leading-relaxed">
        {renderInlineMarkdown(paraLines.join(" "))}
      </p>
    );
  }

  return <div className="space-y-3">{blocks}</div>;
}

export default function OverviewTab({ overview, auditLogs, onRefresh }: Props) {
  const { locale, t, formatDateTime } = useI18n();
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

  const [reportOpen, setReportOpen] = useState(false);
  const [reportLang, setReportLang] = useState<Locale>(locale);
  const [reportData, setReportData] = useState<ProjectReportResponse | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState("");
  const [reportCopied, setReportCopied] = useState(false);
  const [previewMode, setPreviewMode] = useState<"rendered" | "raw">("rendered");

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
        <div className="flex items-center justify-between gap-2 flex-wrap mb-4">
          <div className="flex items-center gap-2">
            <Target className="w-5 h-5 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900">{t("overview.sectionTitle")}</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleOpenReport}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 font-medium transition"
            >
              <FileText className="w-3.5 h-3.5" />
              {t("report.exportBtn")}
            </button>
            {canManage && !editing && (
              <button
                onClick={() => setEditing(true)}
                className="text-xs px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium"
              >
                {t("overview.editBtn")}
              </button>
            )}
          </div>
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

      {/* BYOK Semantic Auditor Configuration */}
      <SemanticAuditorCard project={project} />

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

      {/* Retrospective Report Modal */}
      {reportOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setReportOpen(false);
            }
          }}
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <FileText className="w-5 h-5 text-indigo-600 shrink-0" />
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    {tReport("report.modalTitle")} · {project.name}
                  </h3>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">{tReport("report.modalSubtitle")}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium">
                  <span className="px-2 text-slate-500">{tReport("report.langLabel")}</span>
                  <button
                    type="button"
                    onClick={() => handleSwitchReportLang("zh")}
                    disabled={reportLoading}
                    className={`px-2.5 py-1 rounded-md transition ${
                      reportLang === "zh"
                        ? "bg-indigo-600 text-white"
                        : "text-slate-600 hover:text-slate-900"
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
                        ? "bg-indigo-600 text-white"
                        : "text-slate-600 hover:text-slate-900"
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
                  className="p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${reportLoading ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  title={tReport("common.close")}
                  className="p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {reportLoading && !reportData ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500 text-sm">
                  <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
                  <span>{tReport("report.loading")}</span>
                </div>
              ) : reportError ? (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 flex items-center justify-between gap-3 text-sm text-rose-700">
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
                    <div className="text-xs text-slate-500">
                      {tReport("report.generatedAt", { time: formatReportDateTime(reportData.generated_at) })}
                      {reportData.filename && (
                        <span className="ml-2 font-mono text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                          {reportData.filename}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyMarkdown}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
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
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 transition shadow-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{tReport("report.downloadMd")}</span>
                      </button>
                    </div>
                  </div>

                  {/* Summary Stats Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                      <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        {tReport("report.statsCompletion")}
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-bold text-slate-900">
                          {reportData.summary_stats.completion_percent}%
                        </span>
                        <span className="text-xs text-slate-500">
                          {tReport("report.statsCompletionDetail", {
                            done: reportData.summary_stats.done_tasks,
                            leaf: reportData.summary_stats.leaf_tasks,
                            total: reportData.summary_stats.total_tasks,
                          })}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full"
                          style={{ width: `${reportData.summary_stats.completion_percent}%` }}
                        />
                      </div>
                      <div className="text-xs text-slate-600">
                        {tReport("report.statsInFlow", {
                          inProgress: reportData.summary_stats.in_progress_tasks,
                          inReview: reportData.summary_stats.in_review_tasks,
                          blocked: reportData.summary_stats.blocked_tasks,
                        })}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                      <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-indigo-600" />
                        {tReport("report.statsVerification")}
                      </div>
                      <div className="text-lg font-bold text-slate-900">
                        {tReport("report.statsTotalSubmissions", {
                          total: reportData.summary_stats.total_submissions,
                        })}
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                          {tReport("report.statsCliVerified", {
                            count: reportData.summary_stats.cli_verified_submissions,
                          })}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-medium">
                          {tReport("report.statsCiVerified", {
                            count: reportData.summary_stats.ci_verified_submissions,
                          })}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-medium">
                          {tReport("report.statsSelfReported", {
                            count: reportData.summary_stats.self_reported_submissions,
                          })}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                      <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                        <AlertTriangle
                          className={`w-4 h-4 ${
                            reportData.summary_stats.open_conflicts > 0 ||
                            reportData.summary_stats.unresolved_blockers > 0
                              ? "text-amber-600"
                              : "text-slate-400"
                          }`}
                        />
                        {tReport("report.statsConflicts")}
                      </div>
                      <div className="text-sm font-semibold text-slate-900">
                        {tReport("report.statsConflictsDetail", {
                          total: reportData.summary_stats.total_conflicts,
                          open: reportData.summary_stats.open_conflicts,
                          waived: reportData.summary_stats.waived_conflicts,
                        })}
                      </div>
                      <div className="text-xs text-slate-600">
                        {tReport("report.statsCommentsDetail", {
                          comments: reportData.summary_stats.total_comments,
                          blockers: reportData.summary_stats.unresolved_blockers,
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Contributors Table */}
                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
                      <Users className="w-4 h-4 text-indigo-600" />
                      <h4 className="text-sm font-bold text-slate-900">
                        {tReport("report.contributorsTitle")}
                      </h4>
                    </div>
                    {reportData.contributors.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500">{tReport("report.contributorsEmpty")}</div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-50/70 text-slate-600 border-b border-slate-200">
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
                          <tbody className="divide-y divide-slate-100">
                            {reportData.contributors.map((contrib) => (
                              <tr key={contrib.user_id} className="hover:bg-slate-50/60">
                                <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                                  {contrib.display_name}
                                </td>
                                <td className="px-4 py-2.5">
                                  {contrib.agent_names.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {contrib.agent_names.map((agentName) => (
                                        <span
                                          key={agentName}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 text-[11px]"
                                        >
                                          <Bot className="w-3 h-3" />
                                          {agentName}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-slate-400">{tReport("report.noAgents")}</span>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-right font-semibold text-emerald-700">
                                  {contrib.tasks_completed}
                                </td>
                                <td className="px-4 py-2.5 text-right text-slate-700">
                                  {contrib.submissions_count}
                                </td>
                                <td className="px-4 py-2.5 text-right text-slate-700">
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
                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900">
                        {tReport("report.markdownPreviewTitle")}
                      </h4>
                      <div className="inline-flex items-center rounded-lg bg-slate-200/70 p-0.5 text-xs font-medium">
                        <button
                          type="button"
                          onClick={() => setPreviewMode("rendered")}
                          className={`px-2.5 py-1 rounded-md transition ${
                            previewMode === "rendered"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {tReport("report.previewModeRendered")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewMode("raw")}
                          className={`px-2.5 py-1 rounded-md transition ${
                            previewMode === "raw"
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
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
                        <pre className="text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed">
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
