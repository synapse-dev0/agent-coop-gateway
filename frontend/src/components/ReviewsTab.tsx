"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileCheck2,
  FileDiff,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  HelpCircle,
  Lightbulb,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Workflow,
  XCircle,
} from "lucide-react";

import { SimpleMarkdownView } from "@/components/SimpleMarkdown";
import { apiFetch, getApiBase } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  AuditCriterionStatus,
  AuditRunStatus,
  AuditorConfig,
  Project,
  SemanticAuditRun,
  Submission,
  TaskItem,
  VerificationMetadata,
} from "@/lib/types";

interface Props {
  project: Project;
  tasks: TaskItem[];
  submissions: Submission[];
  initialQueue?: "pending" | "blocked";
  queueTick?: number;
  onRefresh: () => Promise<void>;
}

function hasVerificationMetadata(meta?: VerificationMetadata | null): meta is VerificationMetadata {
  return Boolean(meta && Object.keys(meta).length > 0);
}

function isSafeHttpUrl(url?: string | null): url is string {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

function VerificationBadges({ submission }: { submission: Submission }) {
  const { t } = useI18n();
  const isCiVerified = submission.verification_source === "ci_verified";
  const isCliVerified = submission.verification_source === "cli_verified";
  const meta = submission.verification_metadata;
  const ciStatus = meta?.ci_status ?? null;
  const testPassed = meta?.test_passed;
  const exitCode = typeof meta?.test_exit_code === "number" ? meta.test_exit_code : null;

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      {isCiVerified ? (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200/80 font-medium">
          <ShieldCheck className="w-3 h-3" />
          {t("reviews.ciVerified")}
        </span>
      ) : isCliVerified ? (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/80 font-medium">
          <ShieldCheck className="w-3 h-3" />
          {t("reviews.cliVerified")}
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-600 border border-zinc-200 font-medium">
          <FileText className="w-3 h-3" />
          {t("reviews.selfReported")}
        </span>
      )}

      {ciStatus === "passed" && (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/80 font-medium">
          <CheckCircle2 className="w-3 h-3" />
          {t("reviews.ciPassed")}
        </span>
      )}

      {ciStatus === "failed" && (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200/80 font-medium">
          <XCircle className="w-3 h-3" />
          {t("reviews.ciFailed")}
        </span>
      )}

      {ciStatus === "pending" && (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 font-medium">
          <Clock className="w-3 h-3" />
          {t("reviews.ciPending")}
        </span>
      )}

      {(isCliVerified || (isCiVerified && !ciStatus)) && testPassed === true && (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/80 font-medium font-mono">
          <CheckCircle2 className="w-3 h-3" />
          {t("reviews.testsPassed")}
          {exitCode !== null ? ` · exit ${exitCode}` : ""}
        </span>
      )}

      {(isCliVerified || (isCiVerified && !ciStatus)) && testPassed === false && (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200/80 font-medium font-mono">
          <XCircle className="w-3 h-3" />
          {t("reviews.testsFailed")}
          {exitCode !== null ? ` · exit ${exitCode}` : ""}
        </span>
      )}
    </div>
  );
}

function VerificationEvidenceCard({ submission }: { submission: Submission }) {
  const { t, formatDateTime } = useI18n();
  const meta = submission.verification_metadata;
  if (!hasVerificationMetadata(meta)) return null;

  const isCiVerified = submission.verification_source === "ci_verified";
  const isCliVerified = submission.verification_source === "cli_verified";
  const verifiedTime = meta.verified_at ? formatDateTime(meta.verified_at) : null;
  const diffFilesCount = typeof meta.diff_files_count === "number" ? meta.diff_files_count : null;
  const testExitCode = typeof meta.test_exit_code === "number" ? meta.test_exit_code : null;
  const prNumber = typeof meta.pr_number === "number" ? meta.pr_number : null;
  const prHref = isSafeHttpUrl(submission.pr_url)
    ? submission.pr_url.trim()
    : meta.repo_full_name && prNumber !== null
      ? `https://github.com/${meta.repo_full_name}/pull/${prNumber}`
      : null;
  const ciRunHref = isSafeHttpUrl(meta.ci_run_url) ? meta.ci_run_url.trim() : null;
  const hasCiDetails = Boolean(
    meta.ci_provider || meta.workflow_name || prNumber !== null || ciRunHref || meta.repo_full_name
  );
  const outputTail =
    typeof meta.test_output_tail === "string" && meta.test_output_tail.trim()
      ? meta.test_output_tail
      : null;
  const outputLineCount = outputTail ? outputTail.split(/\r?\n/).length : 0;

  return (
    <div
      className={`rounded-lg border bg-white p-3.5 space-y-2.5 text-xs ${
        isCiVerified
          ? "border-blue-200/80"
          : isCliVerified
            ? "border-emerald-200/80"
            : "border-zinc-200"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-zinc-900">
          <ShieldCheck
            className={`w-4 h-4 ${
              isCiVerified ? "text-blue-600" : isCliVerified ? "text-emerald-600" : "text-zinc-500"
            }`}
          />
          <span>{isCiVerified ? t("reviews.ciEvidenceTitle") : t("reviews.evidenceTitle")}</span>
          {meta.cli_version && (
            <span className="px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-700 font-mono font-normal">
              coop-cli v{meta.cli_version}
            </span>
          )}
          {meta.ci_provider && (
            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-mono font-normal">
              {meta.ci_provider}
            </span>
          )}
        </div>
        {verifiedTime && (
          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-zinc-400 tabular-nums">
            <Clock className="w-3 h-3" />
            {verifiedTime}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-zinc-600">
        {hasCiDetails && (
          <div className="sm:col-span-2 flex flex-wrap items-center gap-2 rounded-lg bg-zinc-50 border border-zinc-200 px-2.5 py-2">
            {meta.ci_provider && (
              <span className="inline-flex items-center gap-1">
                <span className="text-zinc-500">{t("reviews.ciProviderLabel")}</span>
                <code className="font-mono text-zinc-900">{meta.ci_provider}</code>
              </span>
            )}
            {meta.repo_full_name && (
              <span className="inline-flex items-center gap-1">
                <span className="text-zinc-500">{t("reviews.ciRepoLabel")}</span>
                <code className="font-mono text-zinc-900">{meta.repo_full_name}</code>
              </span>
            )}
            {meta.workflow_name && (
              <span className="inline-flex items-center gap-1">
                <Workflow className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <span className="text-zinc-500">{t("reviews.ciWorkflowLabel")}</span>
                <code className="font-mono text-zinc-900">{meta.workflow_name}</code>
              </span>
            )}
            {prNumber !== null &&
              (prHref ? (
                <a
                  href={prHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-zinc-200 text-zinc-800 font-medium hover:bg-zinc-100"
                >
                  <GitPullRequest className="w-3 h-3" />
                  <span>{t("reviews.ciPrBadge", { number: prNumber })}</span>
                  {meta.pr_title && <span className="max-w-48 truncate text-zinc-500">· {meta.pr_title}</span>}
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-zinc-200 text-zinc-700 font-medium">
                  <GitPullRequest className="w-3 h-3" />
                  <span>{t("reviews.ciPrBadge", { number: prNumber })}</span>
                </span>
              ))}
            {ciRunHref && (
              <a
                href={ciRunHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-900 text-white font-medium hover:bg-zinc-800"
              >
                <span>{t("reviews.ciViewRun")}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        )}
        {meta.base_ref && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-zinc-500">{t("reviews.baseRef")}</span>
            <code className="scope-chip">{meta.base_ref}</code>
          </div>
        )}

        {(meta.git_branch || meta.git_commit_sha) && (
          <div className="flex items-center gap-2 flex-wrap">
            {meta.git_branch && (
              <span className="inline-flex items-center gap-1">
                <GitBranch className="w-3.5 h-3.5 text-zinc-400" />
                <code className="font-mono text-zinc-800">{meta.git_branch}</code>
              </span>
            )}
            {meta.git_commit_sha && (
              <span className="inline-flex items-center gap-1" title={meta.git_commit_sha}>
                <GitCommitHorizontal className="w-3.5 h-3.5 text-zinc-400" />
                <code className="font-mono text-zinc-800">{meta.git_commit_sha.slice(0, 10)}</code>
              </span>
            )}
          </div>
        )}

        {(diffFilesCount !== null || meta.diff_stat) && (
          <div className="sm:col-span-2 flex items-start gap-1.5 flex-wrap">
            <FileDiff className="w-3.5 h-3.5 text-zinc-400 mt-0.5 shrink-0" />
            <div className="flex flex-wrap items-center gap-1.5">
              {diffFilesCount !== null && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-medium tabular-nums">
                  {t("reviews.diffFilesCount", { count: diffFilesCount })}
                </span>
              )}
              {meta.diff_stat && <code className="font-mono text-zinc-700">{meta.diff_stat}</code>}
            </div>
          </div>
        )}

        {meta.test_command && (
          <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-50 border border-zinc-200 px-2.5 py-1.5">
            <code className="font-mono text-zinc-800 break-all">$ {meta.test_command}</code>
            {testExitCode !== null && (
              <span
                className={`shrink-0 px-1.5 py-0.5 rounded font-mono ${
                  testExitCode === 0
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-rose-100 text-rose-800"
                }`}
              >
                exit {testExitCode}
              </span>
            )}
          </div>
        )}
      </div>

      {outputTail && (
        <details className="rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-100 overflow-hidden">
          <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-900 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-emerald-400" />
              {t("reviews.outputTailSummary")}
            </span>
            <span className="text-[11px] text-zinc-400 font-mono tabular-nums">
              {t("reviews.outputLines", { count: outputLineCount })}
            </span>
          </summary>
          <pre className="border-t border-zinc-800 px-3 py-2.5 text-[11px] leading-relaxed font-mono text-emerald-300 whitespace-pre-wrap break-all max-h-64 overflow-y-auto">
            {outputTail}
          </pre>
        </details>
      )}
    </div>
  );
}

function getAuditStatusMeta(
  status: AuditRunStatus,
  t: ReturnType<typeof useI18n>["t"]
): { badgeClass: string; label: string } {
  if (status === "passed") {
    return {
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      label: t("auditor.statusPassed"),
    };
  }
  if (status === "warning") {
    return {
      badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      label: t("auditor.statusWarning"),
    };
  }
  return {
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    label: t("auditor.statusError"),
  };
}

function getCriterionStatusMeta(
  status: AuditCriterionStatus,
  t: ReturnType<typeof useI18n>["t"]
): { badgeClass: string; label: string } {
  if (status === "met") {
    return {
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      label: t("auditor.criterionMet"),
    };
  }
  if (status === "unclear") {
    return {
      badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      label: t("auditor.criterionUnclear"),
    };
  }
  return {
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    label: t("auditor.criterionMissing"),
  };
}

function SemanticPreReviewPanel({
  submission,
  auditRun,
  auditorConfig,
  canTrigger,
  running,
  onRunAudit,
}: {
  submission: Submission;
  auditRun?: SemanticAuditRun;
  auditorConfig: AuditorConfig | null;
  canTrigger: boolean;
  running: boolean;
  onRunAudit: (submission: Submission) => void;
}) {
  const { t, formatDateTime } = useI18n();
  const auditorDisabled = auditorConfig !== null && !auditorConfig.enabled;
  const statusMeta = auditRun ? getAuditStatusMeta(auditRun.status, t) : null;

  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-3.5 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900">
            <Sparkles className="w-3.5 h-3.5 text-zinc-700" />
            {t("auditor.reviewPanelTitle")}
          </span>
          {auditRun && statusMeta && (
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium ${statusMeta.badgeClass}`}>
              {auditRun.status === "passed" ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : auditRun.status === "warning" ? (
                <AlertTriangle className="w-3 h-3" />
              ) : (
                <XCircle className="w-3 h-3" />
              )}
              {statusMeta.label}
            </span>
          )}
          {auditRun && (
            <span className="px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-700 border border-zinc-200 font-mono tabular-nums">
              {auditRun.score !== null
                ? t("auditor.scoreLabel", { score: auditRun.score })
                : t("auditor.scoreNA")}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {auditRun && (
            <span className="text-[11px] text-zinc-400 font-mono">
              {t("auditor.runMeta", {
                provider: auditRun.provider,
                model: auditRun.model,
                latency: auditRun.latency_ms,
                time: formatDateTime(auditRun.created_at),
              })}
            </span>
          )}
          {canTrigger && (
            <button
              type="button"
              onClick={() => onRunAudit(submission)}
              disabled={running || auditorDisabled}
              title={auditorDisabled ? t("auditor.reviewDisabledHint") : undefined}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-zinc-200 bg-zinc-50 text-zinc-800 font-medium hover:bg-zinc-100 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-zinc-600" />
              )}
              {running
                ? t("auditor.reviewRunningBtn")
                : auditRun
                  ? t("auditor.reviewRerunBtn")
                  : t("auditor.reviewRunBtn")}
            </button>
          )}
        </div>
      </div>

      {!auditRun ? (
        <p className="text-zinc-500">
          {auditorDisabled ? t("auditor.reviewDisabledHint") : t("auditor.reviewEmptyHint")}
        </p>
      ) : (
        <div className="space-y-2.5">
          <div className="rounded-lg bg-zinc-50 border border-zinc-200 px-3 py-2 text-zinc-700 leading-relaxed">
            <span className="font-semibold text-zinc-900">{t("auditor.summaryLabel")}</span>
            {auditRun.summary || t("auditor.noSummary")}
          </div>

          {auditRun.criteria_checks.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-semibold text-zinc-800">
                {t("auditor.criteriaChecksTitle", { count: auditRun.criteria_checks.length })}
              </div>
              <div className="space-y-1.5">
                {auditRun.criteria_checks.map((item, idx) => {
                  const itemMeta = getCriterionStatusMeta(item.status, t);
                  return (
                    <div
                      key={idx}
                      className="rounded-lg border border-zinc-200 bg-zinc-50/50 px-3 py-2 flex flex-col sm:flex-row sm:items-start justify-between gap-2"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-medium text-zinc-900">{item.criterion}</div>
                        {item.note && <div className="text-zinc-600">{item.note}</div>}
                      </div>
                      <span
                        className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium ${itemMeta.badgeClass}`}
                      >
                        {item.status === "met" ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : item.status === "unclear" ? (
                          <HelpCircle className="w-3 h-3" />
                        ) : (
                          <XCircle className="w-3 h-3" />
                        )}
                        {itemMeta.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {auditRun.warnings.length > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 space-y-1">
              <div className="font-semibold text-amber-800 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                {t("auditor.warningsTitle", { count: auditRun.warnings.length })}
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-amber-900">
                {auditRun.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {auditRun.suggestions.length > 0 && (
            <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-2.5 space-y-1">
              <div className="font-semibold text-zinc-900 flex items-center gap-1">
                <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                {t("auditor.suggestionsTitle", { count: auditRun.suggestions.length })}
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-zinc-700">
                {auditRun.suggestions.map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function ReviewsTab({
  project,
  tasks,
  submissions,
  initialQueue,
  queueTick = 0,
  onRefresh,
}: Props) {
  const { locale, t } = useI18n();
  const canWaive = project.my_permissions.includes("task:waive_scope");
  const canReview =
    project.my_permissions.includes("task:review") || project.my_permissions.includes("task:approve");
  const canRunAudit = project.my_permissions.includes("task:read");

  const taskMap = new Map(tasks.map((tItem) => [tItem.id, tItem]));
  const scopeBlockedSubs = submissions.filter((s) => s.status === "scope_blocked");
  const inReviewTasks = tasks.filter((tItem) => tItem.status === "in_review");

  const [queueTab, setQueueTab] = useState<"pending" | "blocked">(() => {
    if (initialQueue) return initialQueue;
    if (inReviewTasks.length === 0 && scopeBlockedSubs.length > 0) return "blocked";
    return "pending";
  });
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (initialQueue) {
      setQueueTab(initialQueue);
    }
  }, [initialQueue, queueTick]);

  function toggleCardDetails(id: string) {
    setExpandedCardIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const [waiveTarget, setWaiveTarget] = useState<Submission | null>(null);
  const [waiveReason, setWaiveReason] = useState("");
  const [reviewTaskTarget, setReviewTaskTarget] = useState<TaskItem | null>(null);
  const [checklist, setChecklist] = useState<Record<string, { passed: boolean; note: string }>>({});
  const [comment, setComment] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const [auditorConfig, setAuditorConfig] = useState<AuditorConfig | null>(null);
  const [latestSubmissionAudits, setLatestSubmissionAudits] = useState<Record<string, SemanticAuditRun>>({});
  const [auditingSubmissionId, setAuditingSubmissionId] = useState<string | null>(null);

  const submissionIdsKey = useMemo(
    () => submissions.map((s) => s.id).join(","),
    [submissions]
  );

  const loadSubmissionAudits = useCallback(async () => {
    try {
      const [cfg, runs] = await Promise.all([
        apiFetch<AuditorConfig>(`/api/v1/projects/${project.id}/auditor/config`),
        apiFetch<SemanticAuditRun[]>(
          `/api/v1/projects/${project.id}/auditor/runs?target_type=submission_review&limit=200`
        ),
      ]);
      setAuditorConfig(cfg);
      const map: Record<string, SemanticAuditRun> = {};
      for (const run of runs) {
        if (!map[run.target_id]) {
          map[run.target_id] = run;
        }
      }
      setLatestSubmissionAudits(map);
    } catch {
      // Fail-open: never block review queue rendering when auditor data is unavailable
    }
  }, [project.id]);

  useEffect(() => {
    void loadSubmissionAudits();
  }, [loadSubmissionAudits, submissionIdsKey]);

  async function handleRunSubmissionAudit(submission: Submission) {
    setFeedback(null);
    setAuditingSubmissionId(submission.id);
    try {
      const run = await apiFetch<SemanticAuditRun>(
        `/api/v1/projects/${project.id}/submissions/${submission.id}/semantic-audit`,
        {
          method: "POST",
          body: JSON.stringify({ lang: locale }),
        }
      );
      setLatestSubmissionAudits((prev) => ({ ...prev, [submission.id]: run }));
      setFeedback({ type: "ok", msg: t("auditor.reviewRunOk") });
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("auditor.reviewRunFailed"),
      });
    } finally {
      setAuditingSubmissionId((prev) => (prev === submission.id ? null : prev));
    }
  }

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
      setFeedback({ type: "ok", msg: t("reviews.waiveOk") });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("reviews.waiveFailed") });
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
        msg: decision === "approve" ? t("reviews.approveOk") : t("reviews.rejectOk"),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("reviews.reviewFailed") });
    }
  }

  return (
    <div className="space-y-6">
      {/* Queue Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-xl border border-zinc-200 bg-zinc-100/80 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setQueueTab("pending")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition ${
              queueTab === "pending"
                ? "bg-white text-zinc-950 shadow-xs"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>{t("reviews.tabPending")}</span>
            <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
              {inReviewTasks.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setQueueTab("blocked")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition ${
              queueTab === "blocked"
                ? "bg-white text-zinc-950 shadow-xs"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <ShieldAlert
              className={`w-3.5 h-3.5 ${scopeBlockedSubs.length > 0 ? "text-rose-600" : ""}`}
            />
            <span>{t("reviews.tabBlocked")}</span>
            {scopeBlockedSubs.length > 0 ? (
              <span className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded bg-rose-50 text-rose-700 border border-rose-200">
                {scopeBlockedSubs.length}
              </span>
            ) : (
              <span className="text-[11px] font-mono text-zinc-400 tabular-nums">0</span>
            )}
          </button>
        </div>
      </div>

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

      {queueTab === "blocked" ? (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600" />
            {t("reviews.blockedQueueTitle")}
          </h2>
          {scopeBlockedSubs.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-zinc-300 p-10 text-center text-xs text-zinc-500">
              {t("conflicts.emptyDesc")}
            </div>
          ) : (
            scopeBlockedSubs.map((sub) => {
              const matchedTask = taskMap.get(sub.task_id);
              const detailsOpen = Boolean(expandedCardIds[sub.id]);
              const showPreReview = Boolean(
                auditorConfig?.enabled || latestSubmissionAudits[sub.id]
              );
              return (
                <div
                  key={sub.id}
                  className="bg-white rounded-xl border border-rose-200 border-l-4 border-l-rose-500 p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-zinc-950">
                        {matchedTask?.title || sub.task_id}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-800 font-medium">
                        {t("reviews.scopeBlockedBadge")}
                      </span>
                      <VerificationBadges submission={sub} />
                    </div>
                    {canWaive && (
                      <button
                        onClick={() => {
                          setWaiveTarget(sub);
                          setWaiveReason("");
                        }}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 transition"
                      >
                        {t("reviews.waiveBtn")}
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-zinc-700 leading-relaxed">{sub.summary}</p>
                  <div className="text-xs flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-rose-700">{t("reviews.outOfBoundsPaths")}</span>
                    {sub.out_of_bounds_scopes.map((s) => (
                      <code
                        key={s}
                        className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 font-mono text-rose-800 text-[11px]"
                      >
                        {s}
                      </code>
                    ))}
                  </div>

                  {(hasVerificationMetadata(sub.verification_metadata) || showPreReview) && (
                    <div>
                      <button
                        type="button"
                        onClick={() => toggleCardDetails(sub.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-zinc-950 transition"
                      >
                        {detailsOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                        {detailsOpen ? t("reviews.hideDetails") : t("reviews.showDetails")}
                      </button>
                    </div>
                  )}

                  {detailsOpen && (
                    <div className="space-y-3 pt-1">
                      <VerificationEvidenceCard submission={sub} />
                      {showPreReview && (
                        <SemanticPreReviewPanel
                          submission={sub}
                          auditRun={latestSubmissionAudits[sub.id]}
                          auditorConfig={auditorConfig}
                          canTrigger={canRunAudit}
                          running={auditingSubmissionId === sub.id}
                          onRunAudit={handleRunSubmissionAudit}
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* Pending Review Queue */
        <div className="space-y-4">
          <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-zinc-700" />
            {t("reviews.pendingQueueTitle", { count: inReviewTasks.length })}
          </h2>

          {inReviewTasks.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-zinc-300 p-10 text-center text-xs text-zinc-500">
              {t("reviews.emptyPending")}
            </div>
          ) : (
            inReviewTasks.map((task) => {
              const latestSub = submissions.find(
                (s) => s.task_id === task.id && s.status !== "scope_blocked"
              );
              const detailsOpen = Boolean(expandedCardIds[task.id]);
              const showPreReview = Boolean(
                latestSub && (auditorConfig?.enabled || latestSubmissionAudits[latestSub.id])
              );
              const hasExpandableBody = Boolean(
                latestSub &&
                  (hasVerificationMetadata(latestSub.verification_metadata) ||
                    latestSub.git_branch ||
                    latestSub.git_commit_sha ||
                    latestSub.pr_url ||
                    latestSub.deliverable_markdown ||
                    latestSub.attachments.length > 0 ||
                    showPreReview)
              );

              return (
                <div key={task.id} className="bg-white rounded-xl border border-zinc-200 p-5 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-zinc-950">{task.title}</h3>
                        {!task.is_leaf && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-zinc-700">
                            {t("reviews.parentIntegrationBadge")}
                          </span>
                        )}
                        {latestSub?.status === "pre_approved" && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                            {t("reviews.preApprovedBadge")}
                          </span>
                        )}
                      </div>
                      {task.goal_alignment && (
                        <p className="text-xs text-zinc-500 mt-1">
                          {t("reviews.goalAlignment", { goal: task.goal_alignment })}
                        </p>
                      )}
                    </div>
                    {canReview && (
                      <button
                        onClick={() => openReviewModal(task)}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 transition shrink-0"
                      >
                        {t("reviews.openChecklistBtn")}
                      </button>
                    )}
                  </div>

                  {latestSub && (
                    <div className="rounded-xl bg-zinc-50/70 border border-zinc-200 p-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-zinc-900">
                          {t("reviews.deliverySummary", { summary: latestSub.summary })}
                        </div>
                        <VerificationBadges submission={latestSub} />
                      </div>

                      {latestSub.waiver_reason && (
                        <div className="flex items-center gap-1.5 text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{t("reviews.waivedNote", { reason: latestSub.waiver_reason })}</span>
                        </div>
                      )}

                      {latestSub.changed_scopes.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-zinc-500">{t("reviews.changedListLabel")}</span>
                          {latestSub.changed_scopes.map((s) => (
                            <code key={s} className="scope-chip">
                              {s}
                            </code>
                          ))}
                        </div>
                      )}

                      {hasExpandableBody && (
                        <div className="pt-0.5">
                          <button
                            type="button"
                            onClick={() => toggleCardDetails(task.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-zinc-950 transition"
                          >
                            {detailsOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                            {detailsOpen ? t("reviews.hideDetails") : t("reviews.showDetails")}
                          </button>
                        </div>
                      )}

                      {detailsOpen && (
                        <div className="space-y-4 pt-2 border-t border-zinc-200/70">
                          {(hasVerificationMetadata(latestSub.verification_metadata) ||
                            latestSub.git_branch ||
                            latestSub.git_commit_sha ||
                            latestSub.pr_url) && (
                            <div className="space-y-2">
                              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                                {t("reviews.tierEvidence")}
                              </div>
                              <div className="flex flex-wrap gap-3 text-zinc-600">
                                {latestSub.git_branch && (
                                  <span>
                                    {t("reviews.branchLabel")}
                                    <code className="font-mono text-zinc-900">{latestSub.git_branch}</code>
                                  </span>
                                )}
                                {latestSub.git_commit_sha && (
                                  <span>
                                    {t("reviews.commitLabel")}
                                    <code className="font-mono text-zinc-900">
                                      {latestSub.git_commit_sha.slice(0, 10)}
                                    </code>
                                  </span>
                                )}
                                {latestSub.pr_url && (
                                  <a
                                    href={latestSub.pr_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-zinc-900 font-medium hover:underline"
                                  >
                                    {t("reviews.viewPr")} <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                              <VerificationEvidenceCard submission={latestSub} />
                            </div>
                          )}

                          {showPreReview && (
                            <div className="space-y-2">
                              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                                {t("reviews.tierPreReview")}
                              </div>
                              <SemanticPreReviewPanel
                                submission={latestSub}
                                auditRun={latestSubmissionAudits[latestSub.id]}
                                auditorConfig={auditorConfig}
                                canTrigger={canRunAudit}
                                running={auditingSubmissionId === latestSub.id}
                                onRunAudit={handleRunSubmissionAudit}
                              />
                            </div>
                          )}

                          <div className="space-y-2">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                              {t("reviews.tierDeliverable")}
                            </div>
                            {latestSub.deliverable_markdown ? (
                              <div className="rounded-lg bg-white border border-zinc-200 p-4 max-h-64 overflow-y-auto">
                                <SimpleMarkdownView markdown={latestSub.deliverable_markdown} />
                              </div>
                            ) : (
                              <div className="rounded-lg bg-white border border-zinc-200 px-3 py-2 text-zinc-400">
                                {t("reviews.noMarkdown")}
                              </div>
                            )}
                            {latestSub.attachments.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {latestSub.attachments.map((att, idx) => (
                                  <a
                                    key={idx}
                                    href={`${getApiBase()}${att.url}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="px-2.5 py-1 rounded-md bg-white border border-zinc-200 text-zinc-800 hover:bg-zinc-50 hover:underline"
                                  >
                                    {att.filename}
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* PM Waiver Modal */}
      {waiveTarget && (
        <div className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleWaive}
            className="bg-white rounded-xl border border-zinc-200 shadow-2xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-sm font-semibold text-zinc-950">{t("reviews.waiveModalTitle")}</h3>
            <p className="text-xs text-zinc-600 leading-relaxed">
              {t("reviews.waiveModalDescPrefix")}
              <span className="font-mono text-rose-700">{waiveTarget.out_of_bounds_scopes.join(", ")}</span>
              {t("reviews.waiveModalDescSuffix")}
            </p>
            <textarea
              required
              rows={3}
              value={waiveReason}
              onChange={(e) => setWaiveReason(e.target.value)}
              placeholder={t("reviews.waiveReasonPlaceholder")}
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWaiveTarget(null)}
                className="px-3.5 py-1.5 text-xs rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs rounded-lg bg-amber-600 text-white font-medium hover:bg-amber-700"
              >
                {t("reviews.waiveConfirmBtn")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Review Checklist Modal */}
      {reviewTaskTarget && (
        <div className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl border border-zinc-200 shadow-2xl max-w-lg w-full p-6 space-y-4 my-8">
            <h3 className="text-sm font-semibold text-zinc-950">
              {t("reviews.reviewModalTitle", { title: reviewTaskTarget.title })}
            </h3>
            {reviewTaskTarget.acceptance_criteria.length === 0 ? (
              <p className="text-xs text-zinc-500">{t("reviews.noCriteria")}</p>
            ) : (
              <div className="space-y-3">
                {reviewTaskTarget.acceptance_criteria.map((c) => (
                  <div key={c.id} className="rounded-lg border border-zinc-200 p-3 space-y-2 text-xs">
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
                        className="mt-0.5 rounded accent-emerald-600"
                      />
                      <div>
                        <span className="font-semibold text-zinc-900">{c.description}</span>
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-600">
                          {c.type === "automated_evidence"
                            ? t("reviews.criterionAuto")
                            : t("reviews.criterionManual")}
                        </span>
                        {c.required && <span className="ml-1 text-rose-600">{t("reviews.criterionRequired")}</span>}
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
                      placeholder={t("reviews.criterionNotePlaceholder")}
                      className="w-full rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs focus:border-zinc-900 focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("reviews.commentLabel")}</label>
              <textarea
                rows={2}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={t("reviews.commentPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
            </div>

            <div className="flex justify-between items-center pt-2">
              <button
                type="button"
                onClick={() => setReviewTaskTarget(null)}
                className="px-3.5 py-2 text-xs rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
              >
                {t("common.close")}
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleReviewSubmit("reject")}
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  {t("reviews.rejectBtn")}
                </button>
                <button
                  type="button"
                  onClick={() => handleReviewSubmit("approve")}
                  className="inline-flex items-center gap-1 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {t("reviews.approveBtn")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
