"use client";

import { useState } from "react";
import { Check, Copy, GitBranch, ShieldCheck, Terminal } from "lucide-react";

import { getApiBase } from "@/lib/api";
import type { Project } from "@/lib/types";

interface Props {
  project: Project;
}

function escapeDoubleQuotes(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export default function CliQuickstartCard({ project }: Props) {
  const apiBase = getApiBase();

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
  const resolvedTestCmd = testCmd.trim() || "<校验命令>";
  const resolvedSummary = summary.trim() || "<交付说明>";

  const loginCmd = `${cliPrefix} login --url ${apiBase} --token <你的_acgu_或_acg_Token> --project ${project.id}`;
  const tasksCmd = `${cliPrefix} tasks --ready`;
  const worktreeCmd = `${cliPrefix} worktree ${resolvedTaskId} --base ${resolvedBaseRef}`;
  const checkCmd = `${cliPrefix} check ${resolvedTaskId} --base ${resolvedBaseRef}`;
  const submitCmd = `${cliPrefix} submit ${resolvedTaskId} --base ${resolvedBaseRef} --test-cmd "${escapeDoubleQuotes(
    resolvedTestCmd
  )}" --summary "${escapeDoubleQuotes(resolvedSummary)}"`;

  const fullWorkflowScript = [
    "# 1. 登录并绑定当前项目",
    loginCmd,
    "",
    "# 2. 查看可认领叶子任务",
    tasksCmd,
    "",
    "# 3. 一键认领并创建隔离 Git Worktree",
    worktreeCmd,
    "",
    "# 4. 本地越界预检",
    checkCmd,
    "",
    "# 5. 采集真实 Diff 与测试结果验真提交",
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
      title: "登录并绑定当前项目",
      desc: "自动预填当前网关地址与 project.id，凭据以 0600 权限保存在 ~/.config/agent-coop/config.json。",
      cmd: loginCmd,
    },
    {
      id: "step-tasks",
      step: "3",
      title: "列出可认领叶子任务",
      desc: "查看当前项目 ready / rejected 叶子任务 ID 与允许修改的 exclusive_scopes。",
      cmd: tasksCmd,
    },
    {
      id: "step-worktree",
      step: "4",
      title: "一键认领并创建隔离 Worktree",
      desc: "自动认领任务锁地并在仓库旁派生独立分支与 git worktree 工作区。",
      cmd: worktreeCmd,
    },
    {
      id: "step-check",
      step: "5",
      title: "本地越界预检",
      desc: "在提交前比对真实 Git 改动与任务 exclusive_scopes，越界直接返回退出码 2。",
      cmd: checkCmd,
    },
    {
      id: "step-submit",
      step: "6",
      title: "采集真实 Diff 与测试结果验真提交",
      desc: "本地执行校验命令并自动上报 verification_source=cli_verified 与实测日志。",
      cmd: submitCmd,
    },
  ];

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Terminal className="w-5 h-5 text-emerald-600" />
            coop-cli 本地实测验真与一键 Worktree 快速引导
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            纯 Python 3.12 标准库零依赖 CLI，一键认领并开启隔离工作区，提交时自动采集真实 Git Diff 与测试日志验真。
          </p>
        </div>

        <button
          type="button"
          onClick={() => copyCommand("full-workflow", fullWorkflowScript)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition"
        >
          {copiedId === "full-workflow" ? (
            <Check className="w-3.5 h-3.5" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
          {copiedId === "full-workflow" ? "已复制全流程脚本" : "复制全流程命令"}
        </button>
      </div>

      {/* Pre-filled project & gateway info */}
      <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-slate-700">
          <span className="inline-flex items-center gap-1 font-medium text-emerald-900">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            已自动预填上下文：
          </span>
          <span>
            网关：<code className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 font-mono">{apiBase}</code>
          </span>
          <span>
            项目 ID：<code className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 font-mono">{project.id}</code>
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-emerald-800">
          <GitBranch className="w-3.5 h-3.5" />
          基准分支：<code className="font-mono font-semibold">{resolvedBaseRef}</code>
        </span>
      </div>

      {/* Step 1: Install or zero-install mode */}
      <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-800">
            1. 安装或免安装运行方式
          </div>
          <div className="inline-flex rounded-lg bg-white p-0.5 border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setRunMode("installed")}
              className={`px-2.5 py-1 rounded-md font-medium transition ${
                runMode === "installed"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              全局安装（uv tool install ./cli）
            </button>
            <button
              type="button"
              onClick={() => setRunMode("module")}
              className={`px-2.5 py-1 rounded-md font-medium transition ${
                runMode === "module"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              免安装运行（python3 -m coop_cli）
            </button>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 px-3 py-2 text-xs">
          <code className="font-mono text-emerald-300 break-all">{installCmd}</code>
          <button
            type="button"
            onClick={() => copyCommand("step-install", installCmd)}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
          >
            {copiedId === "step-install" ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedId === "step-install" ? "已复制" : "复制"}
          </button>
        </div>
      </div>

      {/* Interactive parameters for worktree / check / submit */}
      <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
        <div className="text-xs font-semibold text-slate-800">
          命令参数生成器（填写后实时联动下方 worktree / check / submit 命令）
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <input
            value={taskId}
            onChange={(e) => setTaskId(e.target.value)}
            placeholder="任务 ID（可选，如 ab37475a-...）"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono"
          />
          <input
            value={baseRef}
            onChange={(e) => setBaseRef(e.target.value)}
            placeholder="对比基准分支（默认 main）"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono"
          />
          <input
            value={testCmd}
            onChange={(e) => setTestCmd(e.target.value)}
            placeholder="校验命令（如 cd frontend && npm run build）"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono"
          />
          <input
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="交付说明（如 完成前端 CLI 验真展示）"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
          />
        </div>
      </div>

      {/* Command list */}
      <div className="space-y-3">
        {commandSteps.map((item) => (
          <div key={item.id} className="rounded-xl border border-slate-200 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-900">
                  {item.step}. {item.title}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">{item.desc}</p>
              </div>
              <button
                type="button"
                onClick={() => copyCommand(item.id, item.cmd)}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium transition"
              >
                {copiedId === item.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === item.id ? "已复制" : "复制命令"}
              </button>
            </div>
            <pre className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-mono text-sky-200 overflow-x-auto whitespace-pre-wrap break-all">
              {item.cmd}
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}
