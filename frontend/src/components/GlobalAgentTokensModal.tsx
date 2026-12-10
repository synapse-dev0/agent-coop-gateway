"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Clock,
  Copy,
  Globe,
  KeyRound,
  RefreshCw,
  Shield,
  Terminal,
  Trash2,
  X,
} from "lucide-react";

import { apiFetch } from "@/lib/api";
import type { AgentToken, AgentTokenCreated, Project } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  projects: Project[];
}

type PresetMode = "full" | "developer" | "readonly" | "custom";
type SnippetTab = "mcp_json" | "codex_toml";

const PERMISSION_CATALOG: { key: string; label: string }[] = [
  { key: "project:read", label: "查看项目总目标、红线与进度" },
  { key: "project:manage", label: "修改项目总目标、全局红线与门禁开关" },
  { key: "member:invite", label: "生成邀请链接拉人加入" },
  { key: "member:manage_roles", label: "分配与修改成员角色" },
  { key: "webhook:manage", label: "配置外部 Webhook 推送通知" },
  { key: "contract:read", label: "查看公共契约（只读图纸）" },
  { key: "contract:write", label: "创建与更新公共契约版本" },
  { key: "task:read", label: "查看任务树、依赖与领地" },
  { key: "task:draft", label: "创建任务草稿/提建议" },
  { key: "task:manage", label: "编辑/拆解父子任务、排依赖、划领地" },
  { key: "task:publish", label: "正式发布任务（触发冲突体检）" },
  { key: "task:waive_scope", label: "特批豁免越界修改" },
  { key: "task:release_lease", label: "强制释放超时/停滞任务锁" },
  { key: "task:claim", label: "认领就绪任务并上锁" },
  { key: "task:submit", label: "提交任务交付物与改动清单" },
  { key: "task:review", label: "填写预审意见与验收清单核对" },
  { key: "task:approve", label: "正式验收通过或打回任务" },
  { key: "audit:read", label: "查看全链路审计日志" },
];

const DEVELOPER_PERMS = [
  "project:read",
  "contract:read",
  "task:read",
  "task:draft",
  "task:claim",
  "task:submit",
  "audit:read",
];

const READONLY_PERMS = ["project:read", "contract:read", "task:read", "audit:read"];

const AGENT_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "antigravity", label: "Antigravity" },
  { value: "codex", label: "Codex / Gemini CLI" },
  { value: "claude-code", label: "Claude Code" },
  { value: "cursor", label: "Cursor" },
  { value: "custom", label: "自建 Agent / REST 脚本" },
];

function formatDateTime(value: string | null): string {
  if (!value) return "尚未使用";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildFallbackCodexToml(token: AgentTokenCreated): string {
  return [
    "[mcp_servers.agent_coop_gateway]",
    `url = "${token.mcp_endpoint}"`,
    `http_headers = { Authorization = "Bearer ${token.raw_token}" }`,
  ].join("\n");
}

export default function GlobalAgentTokensModal({ open, onClose, projects }: Props) {
  const [tokens, setTokens] = useState<AgentToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [updatingTokenId, setUpdatingTokenId] = useState<string | null>(null);
  const [revokingTokenId, setRevokingTokenId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // Create form state
  const [tokenName, setTokenName] = useState("");
  const [agentType, setAgentType] = useState("antigravity");
  const [presetMode, setPresetMode] = useState<PresetMode>("full");
  const [customPerms, setCustomPerms] = useState<string[]>(DEVELOPER_PERMS);
  const [defaultProjectId, setDefaultProjectId] = useState<string>("");

  // Newly minted token showcase
  const [newlyCreatedToken, setNewlyCreatedToken] = useState<AgentTokenCreated | null>(null);
  const [snippetTab, setSnippetTab] = useState<SnippetTab>("mcp_json");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    setLoading(true);
    try {
      const list = await apiFetch<AgentToken[]>("/api/v1/users/me/agent-tokens");
      setTokens(list);
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : "加载全局 Agent 工牌失败",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    loadTokens();
  }, [open, loadTokens]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function copyText(id: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  async function handleIssueGlobalToken(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = tokenName.trim();
    if (!trimmedName) {
      setFeedback({ type: "err", msg: "请输入工牌名称" });
      return;
    }
    if (presetMode === "custom" && customPerms.length === 0) {
      setFeedback({ type: "err", msg: "自定义权限模式下请至少勾选 1 个权限点" });
      return;
    }

    let permissionOverrides: string[] | null = null;
    if (presetMode === "developer") {
      permissionOverrides = DEVELOPER_PERMS;
    } else if (presetMode === "readonly") {
      permissionOverrides = READONLY_PERMS;
    } else if (presetMode === "custom") {
      permissionOverrides = customPerms;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const created = await apiFetch<AgentTokenCreated>("/api/v1/users/me/agent-tokens", {
        method: "POST",
        body: JSON.stringify({
          name: trimmedName,
          agent_type: agentType,
          permission_overrides: permissionOverrides,
          default_project_id: defaultProjectId || null,
        }),
      });
      setNewlyCreatedToken(created);
      setSnippetTab(agentType === "codex" ? "codex_toml" : "mcp_json");
      setTokenName("");
      setFeedback({
        type: "ok",
        msg: `全局通用工牌「${created.name}」签发成功，请立即复制保存密钥与配置文件。`,
      });
      await loadTokens();
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : "签发全局工牌失败",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSwitchDefaultProject(tokenId: string, nextProjectId: string) {
    setUpdatingTokenId(tokenId);
    setFeedback(null);
    try {
      const updated = await apiFetch<AgentToken>(`/api/v1/users/me/agent-tokens/${tokenId}`, {
        method: "PATCH",
        body: JSON.stringify({ default_project_id: nextProjectId || null }),
      });
      setTokens((prev) => prev.map((t) => (t.id === tokenId ? updated : t)));
      setFeedback({
        type: "ok",
        msg: updated.default_project_name
          ? `已将默认项目切换为「${updated.default_project_name}」`
          : "已清除默认项目绑定（Agent 可通过 select_project 动态切换）",
      });
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : "切换默认项目失败",
      });
    } finally {
      setUpdatingTokenId(null);
    }
  }

  async function handleRevokeToken(tokenId: string) {
    setRevokingTokenId(tokenId);
    setFeedback(null);
    try {
      await apiFetch<void>(`/api/v1/users/me/agent-tokens/${tokenId}`, { method: "DELETE" });
      setFeedback({ type: "ok", msg: "已吊销该全局 Agent 工牌" });
      await loadTokens();
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : "吊销工牌失败",
      });
    } finally {
      setRevokingTokenId(null);
    }
  }

  const codexTomlText = newlyCreatedToken
    ? newlyCreatedToken.codex_toml_snippet?.trim() || buildFallbackCodexToml(newlyCreatedToken)
    : "";

  const mcpJsonText = newlyCreatedToken
    ? JSON.stringify(newlyCreatedToken.mcp_config_snippet, null, 2)
    : "";

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-4xl w-full my-6 overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/70">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                全局 Agent 接入（用户级通用工牌 <code className="text-indigo-700 text-sm">acgu_</code>）
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                一次配置通吃你参与的所有协作项目，Agent 可通过{" "}
                <code className="font-mono text-slate-700">list_my_projects</code> /{" "}
                <code className="font-mono text-slate-700">select_project</code> 动态切换项目并自动按项目角色收窄权限。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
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

          {/* Create Global Token Form */}
          <form
            onSubmit={handleIssueGlobalToken}
            className="rounded-2xl bg-slate-50 border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo-600" />
                签发新的全局通用工牌
              </div>
              <span className="text-xs text-slate-500">令牌前缀：acgu_（支持 MCP 与 REST API）</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">工牌名称 *</label>
                <input
                  required
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder="例如：我的主力 Antigravity / Codex 全局助手"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Agent 类型</label>
                <select
                  value={agentType}
                  onChange={(e) => setAgentType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  {AGENT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">权限策略预设</label>
                <select
                  value={presetMode}
                  onChange={(e) => setPresetMode(e.target.value as PresetMode)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  <option value="full">继承各项目全部角色权限</option>
                  <option value="developer">开发执行权限（读+认领+提交）</option>
                  <option value="readonly">仅只读观察</option>
                  <option value="custom">自定义权限点</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">默认绑定项目（可选）</label>
                <select
                  value={defaultProjectId}
                  onChange={(e) => setDefaultProjectId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">不预设默认项目（Agent 可随时调用 select_project 切换）</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {presetMode === "custom" && (
              <div className="rounded-xl bg-white border border-slate-200 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">
                    勾选允许该全局工牌使用的最大权限上限（实际执行时仍与项目成员角色取交集）：
                  </span>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setCustomPerms(PERMISSION_CATALOG.map((p) => p.key))}
                      className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-600"
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomPerms(DEVELOPER_PERMS)}
                      className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-600"
                    >
                      开发权限
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomPerms(READONLY_PERMS)}
                      className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-600"
                    >
                      只读
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomPerms([])}
                      className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-600"
                    >
                      清空
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  {PERMISSION_CATALOG.map((perm) => (
                    <label
                      key={perm.key}
                      title={perm.label}
                      className="flex items-start gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={customPerms.includes(perm.key)}
                        onChange={(e) =>
                          setCustomPerms((prev) =>
                            e.target.checked
                              ? [...prev, perm.key]
                              : prev.filter((item) => item !== perm.key)
                          )
                        }
                        className="mt-0.5 rounded border-slate-300 text-indigo-600"
                      />
                      <div className="min-w-0">
                        <div className="font-mono text-slate-800">{perm.key}</div>
                        <div className="text-[11px] text-slate-500 truncate">{perm.label}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs text-slate-500">
                安全原则：全局工牌仅在你本人所属项目生效，且实际权限 = 项目角色权限 ∩ 工牌收窄上限。
              </span>
              <button
                type="submit"
                disabled={submitting}
                className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition"
              >
                <KeyRound className="w-4 h-4" />
                {submitting ? "正在签发..." : "签发全局工牌并生成配置"}
              </button>
            </div>
          </form>

          {/* Newly Minted Token Showcase */}
          {newlyCreatedToken && (
            <div className="rounded-2xl bg-indigo-950 text-slate-100 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-bold text-emerald-300">
                  🎉 全局工牌「{newlyCreatedToken.name}」签发成功！（密钥仅此一次展示，请立即复制保存）
                </div>
                <button
                  type="button"
                  onClick={() => setNewlyCreatedToken(null)}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  收起
                </button>
              </div>

              <div className="text-xs flex items-center justify-between gap-2 bg-slate-900 rounded-lg px-3 py-2 border border-slate-800">
                <code className="break-all text-amber-300">{newlyCreatedToken.raw_token}</code>
                <button
                  type="button"
                  onClick={() => copyText("global-raw-tok", newlyCreatedToken.raw_token)}
                  className="ml-2 shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-100"
                >
                  {copiedId === "global-raw-tok" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  复制 Token
                </button>
              </div>

              {/* Dual-Format Config Tabs */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg bg-slate-900 p-1 border border-slate-800">
                    <button
                      type="button"
                      onClick={() => setSnippetTab("mcp_json")}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition ${
                        snippetTab === "mcp_json"
                          ? "bg-indigo-600 text-white"
                          : "text-slate-300 hover:text-white"
                      }`}
                    >
                      MCP JSON（Antigravity / Cursor / Claude Code）
                    </button>
                    <button
                      type="button"
                      onClick={() => setSnippetTab("codex_toml")}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition inline-flex items-center gap-1 ${
                        snippetTab === "codex_toml"
                          ? "bg-indigo-600 text-white"
                          : "text-slate-300 hover:text-white"
                      }`}
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      Codex TOML（~/.codex/config.toml）
                    </button>
                  </div>

                  {snippetTab === "mcp_json" ? (
                    <button
                      type="button"
                      onClick={() => copyText("global-mcp-json", mcpJsonText)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white"
                    >
                      {copiedId === "global-mcp-json" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      复制 MCP JSON
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => copyText("global-codex-toml", codexTomlText)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white"
                    >
                      {copiedId === "global-codex-toml" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      复制 Codex TOML
                    </button>
                  )}
                </div>

                <pre className="rounded-lg bg-slate-900 border border-slate-800 p-3 text-xs overflow-x-auto text-sky-200">
                  {snippetTab === "mcp_json" ? mcpJsonText : codexTomlText}
                </pre>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 pt-1 border-t border-indigo-900/80">
                <div className="flex items-center gap-2 flex-wrap">
                  <span>REST API 入口：</span>
                  <code className="text-slate-100 bg-slate-900 px-2 py-0.5 rounded">
                    {newlyCreatedToken.rest_api_base}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText("global-rest-api", newlyCreatedToken.rest_api_base)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    {copiedId === "global-rest-api" ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    复制入口
                  </button>
                </div>
                <span className="text-slate-400">
                  Header: <code className="text-slate-200">Authorization: Bearer &lt;Token&gt;</code>
                </span>
              </div>
            </div>
          )}

          {/* Existing Global Tokens List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                我已签发的全局通用工牌（{tokens.length}）
              </h3>
              <button
                type="button"
                onClick={loadTokens}
                disabled={loading}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                刷新
              </button>
            </div>

            {loading && tokens.length === 0 ? (
              <div className="space-y-2">
                {[1, 2].map((n) => (
                  <div key={n} className="h-16 rounded-xl bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : tokens.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                尚未签发任何用户级全局工牌，填写上方表单即可生成一把通吃所有项目的 <code className="font-mono">acgu_</code> 钥匙。
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {tokens.map((t) => {
                  const hasUnknownDefault =
                    Boolean(t.default_project_id) &&
                    !projects.some((p) => p.id === t.default_project_id);

                  return (
                    <div
                      key={t.id}
                      className={`p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs ${
                        t.is_revoked ? "bg-slate-50/80 opacity-75" : "bg-white"
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-slate-900">{t.name}</span>
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">
                            {t.agent_type}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-100">
                            全局通用
                          </span>
                          <code className="text-slate-500 font-mono">{t.token_prefix}...</code>
                          {t.permission_overrides ? (
                            <span
                              title={t.permission_overrides.join(", ")}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200"
                            >
                              <Shield className="w-3 h-3" />
                              已收窄权限（{t.permission_overrides.length} 项）
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Shield className="w-3 h-3" />
                              继承各项目全权限
                            </span>
                          )}
                          {t.is_revoked && (
                            <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-medium">
                              已吊销
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-4 text-slate-500 flex-wrap">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-slate-400" />
                            最近使用：{formatDateTime(t.last_used_at)}
                          </span>
                          <span>创建于：{formatDateTime(t.created_at)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-500">默认项目：</span>
                          <select
                            aria-label={`切换工牌 ${t.name} 的默认项目`}
                            disabled={t.is_revoked || updatingTokenId === t.id}
                            value={t.default_project_id || ""}
                            onChange={(e) => handleSwitchDefaultProject(t.id, e.target.value)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 max-w-52 disabled:bg-slate-100 disabled:text-slate-400 focus:border-indigo-500 focus:outline-none"
                          >
                            <option value="">未指定默认项目</option>
                            {hasUnknownDefault && t.default_project_id && (
                              <option value={t.default_project_id}>
                                {t.default_project_name || t.default_project_id}
                              </option>
                            )}
                            {projects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {!t.is_revoked && (
                          <button
                            type="button"
                            disabled={revokingTokenId === t.id}
                            onClick={() => handleRevokeToken(t.id)}
                            className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-700 hover:underline px-2 py-1 rounded disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {revokingTokenId === t.id ? "吊销中..." : "吊销工牌"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
