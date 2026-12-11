"use client";

import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronUp, Copy, GitBranch, ShieldCheck, Terminal } from "lucide-react";

import { getApiBase } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { Project } from "@/lib/types";

interface Props {
  project: Project;
}

function escapeDoubleQuotes(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export default function CliQuickstartCard({ project }: Props) {
  const { t } = useI18n();
  const [apiBase, setApiBase] = useState<string>(() => getApiBase() || "http://localhost:8100");
  useEffect(() => {
    if (!getApiBase() && typeof window !== "undefined" && window.location?.origin) {
      setApiBase(window.location.origin);
    }
  }, []);

  const [expanded, setExpanded] = useState(false);
  const [runMode, setRunMode] = useState<"installed" | "module">("installed");
  const [taskId, setTaskId] = useState("");
  const [baseRef, setBaseRef] = useState("main");
  const [testCmd, setTestCmd] = useState("");
  const [summary, setSummary] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const cliPrefix = runMode === "installed" ? "coop" : "PYTHONPATH=cli python3 -m coop_cli";
  const installCmd =
    runMode === "installed"
      ? "uv tool install ./cli"
      : "PYTHONPATH=cli python3 -m coop_cli --help";

  const resolvedTaskId = taskId.trim() || "<TASK_ID>";
  const resolvedBaseRef = baseRef.trim() || "main";
  const resolvedTestCmd = testCmd.trim() || t("cli.placeholderTestCmd");
  const resolvedSummary = summary.trim() || t("cli.placeholderSummary");

  const loginCmd = `${cliPrefix} login --url ${apiBase} --token ${t("cli.placeholderToken")} --project ${project.id}`;
  const tasksCmd = `${cliPrefix} tasks --ready`;
  const worktreeCmd = `${cliPrefix} worktree ${resolvedTaskId} --base ${resolvedBaseRef}`;
  const checkCmd = `${cliPrefix} check ${resolvedTaskId} --base ${resolvedBaseRef}`;
  const submitCmd = `${cliPrefix} submit ${resolvedTaskId} --base ${resolvedBaseRef} --test-cmd "${escapeDoubleQuotes(
    resolvedTestCmd
  )}" --summary "${escapeDoubleQuotes(resolvedSummary)}"`;

  const fullWorkflowScript = [
    t("cli.scriptComment1"),
    loginCmd,
    "",
    t("cli.scriptComment2"),
    tasksCmd,
    "",
    t("cli.scriptComment3"),
    worktreeCmd,
    "",
    t("cli.scriptComment4"),
    checkCmd,
    "",
    t("cli.scriptComment5"),
    submitCmd,
  ].join("\n");

  function copyCommand(id: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  const commandSteps = [
    {
      id: "step-login",
      step: "2",
      title: t("cli.stepLoginTitle"),
      desc: t("cli.stepLoginDesc"),
      cmd: loginCmd,
    },
    {
      id: "step-tasks",
      step: "3",
      title: t("cli.stepTasksTitle"),
      desc: t("cli.stepTasksDesc"),
      cmd: tasksCmd,
    },
    {
      id: "step-worktree",
      step: "4",
      title: t("cli.stepWorktreeTitle"),
      desc: t("cli.stepWorktreeDesc"),
      cmd: worktreeCmd,
    },
    {
      id: "step-check",
      step: "5",
      title: t("cli.stepCheckTitle"),
      desc: t("cli.stepCheckDesc"),
      cmd: checkCmd,
    },
    {
      id: "step-submit",
      step: "6",
      title: t("cli.stepSubmitTitle"),
      desc: t("cli.stepSubmitDesc"),
      cmd: submitCmd,
    },
  ];

  return (
    <div className={`bg-white rounded-xl border border-zinc-200 p-6 ${expanded ? "space-y-5" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-600" />
            {t("cli.title")}
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">{t("cli.subtitle")}</p>
        </div>

        <div className="flex items-center gap-2">
          {expanded && (
            <button
              type="button"
              onClick={() => copyCommand("full-workflow", fullWorkflowScript)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 transition"
            >
              {copiedId === "full-workflow" ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedId === "full-workflow" ? t("cli.copiedFull") : t("cli.copyFull")}
            </button>
          )}
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {expanded ? t("common.collapseConfig") : t("common.expandConfig")}
          </button>
        </div>
      </div>

      {expanded && (
        <>
          {/* Pre-filled project & gateway info */}
      <div className="rounded-lg bg-emerald-50/60 border border-emerald-200/80 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-zinc-700">
          <span className="inline-flex items-center gap-1 font-medium text-emerald-900">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            {t("cli.prefilledLabel")}
          </span>
          <span>
            {t("cli.gatewayLabel")}
            <code className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 font-mono text-zinc-900">{apiBase}</code>
          </span>
          <span>
            {t("cli.projectIdLabel")}
            <code className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 font-mono text-zinc-900">{project.id}</code>
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-emerald-800">
          <GitBranch className="w-3.5 h-3.5" />
          {t("cli.baseBranchLabel")}
          <code className="font-mono font-semibold">{resolvedBaseRef}</code>
        </span>
      </div>

      {/* Step 1: Install or zero-install mode */}
      <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-zinc-800">{t("cli.installTitle")}</div>
          <div className="inline-flex rounded-lg bg-white p-0.5 border border-zinc-200 text-xs">
            <button
              type="button"
              onClick={() => setRunMode("installed")}
              className={`px-2.5 py-1 rounded-md font-medium transition ${
                runMode === "installed"
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              {t("cli.modeInstalled")}
            </button>
            <button
              type="button"
              onClick={() => setRunMode("module")}
              className={`px-2.5 py-1 rounded-md font-medium transition ${
                runMode === "module"
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              {t("cli.modeModule")}
            </button>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs">
          <code className="font-mono text-emerald-300 break-all">{installCmd}</code>
          <button
            type="button"
            onClick={() => copyCommand("step-install", installCmd)}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
          >
            {copiedId === "step-install" ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedId === "step-install" ? t("common.copied") : t("common.copy")}
          </button>
        </div>
      </div>

      {/* Interactive parameters for worktree / check / submit */}
      <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-4 space-y-2.5">
        <div className="text-xs font-semibold text-zinc-800">{t("cli.paramBuilderTitle")}</div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <input
            value={taskId}
            onChange={(e) => setTaskId(e.target.value)}
            placeholder={t("cli.taskIdPlaceholder")}
            className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-mono"
          />
          <input
            value={baseRef}
            onChange={(e) => setBaseRef(e.target.value)}
            placeholder={t("cli.baseRefPlaceholder")}
            className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-mono"
          />
          <input
            value={testCmd}
            onChange={(e) => setTestCmd(e.target.value)}
            placeholder={t("cli.testCmdPlaceholder")}
            className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-mono"
          />
          <input
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder={t("cli.summaryPlaceholder")}
            className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs"
          />
        </div>
      </div>

      {/* Command list */}
      <div className="space-y-3">
        {commandSteps.map((item) => (
          <div key={item.id} className="rounded-xl border border-zinc-200 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-zinc-950">
                  {item.step}. {item.title}
                </div>
                <p className="text-[11px] text-zinc-500 mt-0.5">{item.desc}</p>
              </div>
              <button
                type="button"
                onClick={() => copyCommand(item.id, item.cmd)}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-medium transition"
              >
                {copiedId === item.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === item.id ? t("common.copied") : t("cli.copyCommand")}
              </button>
            </div>
            <pre className="rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs font-mono text-zinc-200 overflow-x-auto whitespace-pre-wrap break-all">
              {item.cmd}
            </pre>
          </div>
        ))}
      </div>
        </>
      )}
    </div>
  );
}
