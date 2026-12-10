"use client";

import Link from "next/link";
import { useState } from "react";
import { Bell, Bot, Check, Copy, Globe, KeyRound, Plus, Terminal, Trash2, UserPlus, Users } from "lucide-react";

import CliQuickstartCard from "@/components/CliQuickstartCard";
import { apiFetch } from "@/lib/api";
import {
  ROLE_LABELS,
  type AgentToken,
  type AgentTokenCreated,
  type Invitation,
  type Member,
  type Project,
  type WebhookItem,
} from "@/lib/types";

interface Props {
  project: Project;
  members: Member[];
  invitations: Invitation[];
  tokens: AgentToken[];
  webhooks: WebhookItem[];
  onRefresh: () => Promise<void>;
}

const ALL_ROLES = ["owner", "pm", "contributor", "reviewer"];

export default function TeamAgentsTab({
  project,
  members,
  invitations,
  tokens,
  webhooks,
  onRefresh,
}: Props) {
  const canInvite = project.my_permissions.includes("member:invite");
  const canManageRoles = project.my_permissions.includes("member:manage_roles");
  const canManageWebhooks = project.my_permissions.includes("webhook:manage");

  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Invite form
  const [inviteRole, setInviteRole] = useState("contributor");
  const [inviteMaxUses, setInviteMaxUses] = useState("10");

  // Agent token form
  const [tokenName, setTokenName] = useState("");
  const [agentType, setAgentType] = useState("cursor");
  const [narrowMode, setNarrowMode] = useState<"full" | "readonly" | "custom">("full");
  const [customPerms, setCustomPerms] = useState<string[]>(project.my_permissions);
  const [newlyCreatedToken, setNewlyCreatedToken] = useState<AgentTokenCreated | null>(null);
  const [snippetTab, setSnippetTab] = useState<"mcp_json" | "codex_toml">("mcp_json");

  // Webhook form
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("");

  function copyText(id: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      const inv = await apiFetch<Invitation>(`/api/v1/projects/${project.id}/invitations`, {
        method: "POST",
        body: JSON.stringify({
          default_roles: [inviteRole],
          max_uses: inviteMaxUses ? Number(inviteMaxUses) : null,
        }),
      });
      setFeedback({ type: "ok", msg: `已生成邀请链接！邀请码：${inv.code}` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "生成邀请失败" });
    }
  }

  async function handleToggleRole(member: Member, role: string) {
    setFeedback(null);
    const has = member.roles.includes(role);
    const nextRoles = has ? member.roles.filter((r) => r !== role) : [...member.roles, role];
    if (nextRoles.length === 0) return;
    try {
      await apiFetch(`/api/v1/projects/${project.id}/members/${member.user_id}`, {
        method: "PATCH",
        body: JSON.stringify({ roles: nextRoles }),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "修改角色失败" });
    }
  }

  async function handleIssueToken(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    let permission_overrides: string[] | null = null;
    if (narrowMode === "readonly") {
      permission_overrides = ["project:read", "contract:read", "task:read", "audit:read"];
    } else if (narrowMode === "custom") {
      permission_overrides = customPerms;
    }
    try {
      const created = await apiFetch<AgentTokenCreated>(`/api/v1/projects/${project.id}/agent-tokens`, {
        method: "POST",
        body: JSON.stringify({
          name: tokenName,
          agent_type: agentType,
          permission_overrides,
        }),
      });
      setNewlyCreatedToken(created);
      setSnippetTab(agentType === "codex" ? "codex_toml" : "mcp_json");
      setTokenName("");
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "签发工牌失败" });
    }
  }

  async function handleRevokeToken(tokenId: string) {
    await apiFetch(`/api/v1/projects/${project.id}/agent-tokens/${tokenId}`, { method: "DELETE" });
    await onRefresh();
  }

  async function handleCreateWebhook(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/webhooks`, {
        method: "POST",
        body: JSON.stringify({ name: whName, target_url: whUrl, events: ["*"] }),
      });
      setWhName("");
      setWhUrl("");
      setFeedback({ type: "ok", msg: "已添加 Webhook 实时通知地址" });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "添加 Webhook 失败" });
    }
  }

  async function handleDeleteWebhook(id: string) {
    await apiFetch(`/api/v1/projects/${project.id}/webhooks/${id}`, { method: "DELETE" });
    await onRefresh();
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

      {/* Agent Token Section */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Bot className="w-5 h-5 text-indigo-600" />
            我的 Agent 接入中心（签发实名工牌 & 一键配置 MCP）
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            把签发好的 MCP 配置粘贴到 Claude Code、Cursor、Antigravity 或自建 Agent 里，AI 将自动以你的角色权限参与协作。
          </p>
        </div>

        <div className="rounded-xl bg-indigo-50/70 border border-indigo-200/80 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <div className="space-y-1 text-slate-700">
            <div className="font-semibold text-indigo-950 flex items-center gap-1.5">
              <Globe className="w-4 h-4 text-indigo-600 shrink-0" />
              单项目工牌 vs 跨项目全局工牌
            </div>
            <p className="text-slate-600 leading-relaxed">
              当前页面签发的是<strong className="text-slate-900">单项目工牌（<code>acg_</code>）</strong>，仅限本项目隔离使用；如需一套配置通吃全部参与项目，请使用<strong className="text-slate-900">跨项目全局工牌（<code>acgu_</code>）</strong>，可在项目大厅顶部「全局 Agent 接入」一次配置并按项目动态切换。
            </p>
          </div>
          <Link
            href="/"
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-indigo-200 text-indigo-700 font-medium hover:bg-indigo-50 transition"
          >
            <Globe className="w-3.5 h-3.5" />
            前往大厅配置全局工牌 →
          </Link>
        </div>

        <form onSubmit={handleIssueToken} className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              required
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="工牌名称，如：我的 Cursor 前端助手"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
            <select
              value={agentType}
              onChange={(e) => setAgentType(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="antigravity">Antigravity</option>
              <option value="claude-code">Claude Code</option>
              <option value="cursor">Cursor</option>
              <option value="codex">Codex / Gemini CLI</option>
              <option value="custom">自建 Agent / REST 脚本</option>
            </select>
            <select
              value={narrowMode}
              onChange={(e) => setNarrowMode(e.target.value as "full" | "readonly" | "custom")}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="full">继承我在本项目的全部权限</option>
              <option value="readonly">收窄为「只读观察权限」</option>
              <option value="custom">自定义勾选收窄权限</option>
            </select>
          </div>

          {narrowMode === "custom" && (
            <div className="flex flex-wrap gap-2 pt-1 text-xs">
              {project.my_permissions.map((p) => (
                <label key={p} className="inline-flex items-center gap-1 bg-white border border-slate-200 rounded px-2 py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customPerms.includes(p)}
                    onChange={(e) =>
                      setCustomPerms((prev) =>
                        e.target.checked ? [...prev, p] : prev.filter((item) => item !== p)
                      )
                    }
                  />
                  <span className="font-mono">{p}</span>
                </label>
              ))}
            </div>
          )}

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
          >
            <KeyRound className="w-4 h-4" />
            签发 Agent 工牌并生成接入配置
          </button>
        </form>

        {/* Newly minted token & MCP JSON snippet */}
        {newlyCreatedToken && (
          <div className="rounded-2xl bg-indigo-950 text-slate-100 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-emerald-300">
                🎉 工牌「{newlyCreatedToken.name}」签发成功！（密钥仅此一次展示，请立即复制保存）
              </div>
              <button
                onClick={() => setNewlyCreatedToken(null)}
                className="text-xs text-slate-400 hover:text-white"
              >
                收起
              </button>
            </div>
            <div className="text-xs flex items-center justify-between bg-slate-900 rounded-lg px-3 py-2">
              <code className="break-all text-amber-300">{newlyCreatedToken.raw_token}</code>
              <button
                onClick={() => copyText("raw-tok", newlyCreatedToken.raw_token)}
                className="ml-2 shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700"
              >
                {copiedId === "raw-tok" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                复制 Token
              </button>
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="inline-flex rounded-lg bg-slate-900 p-1 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSnippetTab("mcp_json")}
                    className={`px-3 py-1 rounded-md font-medium transition ${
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
                    className={`px-3 py-1 rounded-md font-medium transition inline-flex items-center gap-1 ${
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
                    onClick={() =>
                      copyText("mcp-json", JSON.stringify(newlyCreatedToken.mcp_config_snippet, null, 2))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-700 hover:bg-indigo-600 text-white"
                  >
                    {copiedId === "mcp-json" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    复制 MCP JSON
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        "codex-toml",
                        newlyCreatedToken.codex_toml_snippet?.trim() ||
                          `[mcp_servers.agent_coop_gateway]\nurl = "${newlyCreatedToken.mcp_endpoint}"\nhttp_headers = { Authorization = "Bearer ${newlyCreatedToken.raw_token}" }`
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-700 hover:bg-indigo-600 text-white"
                  >
                    {copiedId === "codex-toml" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    复制 Codex TOML
                  </button>
                )}
              </div>
              <pre className="rounded-lg bg-slate-900 p-3 text-xs overflow-x-auto text-sky-200">
                {snippetTab === "mcp_json"
                  ? JSON.stringify(newlyCreatedToken.mcp_config_snippet, null, 2)
                  : newlyCreatedToken.codex_toml_snippet?.trim() ||
                    `[mcp_servers.agent_coop_gateway]\nurl = "${newlyCreatedToken.mcp_endpoint}"\nhttp_headers = { Authorization = "Bearer ${newlyCreatedToken.raw_token}" }`}
              </pre>
            </div>
            <div className="text-xs text-slate-400">
              REST API 入口：<code className="text-slate-200">{newlyCreatedToken.rest_api_base}</code>（Header:{" "}
              <code className="text-slate-200">Authorization: Bearer &lt;Token&gt;</code>）
            </div>
          </div>
        )}

        {/* Active Tokens list */}
        <div className="divide-y divide-slate-100">
          {tokens.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">尚未签发任何 Agent 工牌</p>
          ) : (
            tokens.map((t) => (
              <div key={t.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-900">{t.name}</span>
                  <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">{t.agent_type}</span>
                  <code className="text-slate-500">{t.token_prefix}...</code>
                  <span className="text-slate-400">归属：{t.user_display_name}</span>
                  {t.permission_overrides && (
                    <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800">
                      已收窄权限（{t.effective_permissions.length} 项）
                    </span>
                  )}
                  {t.is_revoked && (
                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700">已吊销</span>
                  )}
                </div>
                {!t.is_revoked && (
                  <button
                    onClick={() => handleRevokeToken(t.id)}
                    className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    吊销工牌
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* coop-cli Quickstart Card */}
      <CliQuickstartCard project={project} />

      {/* Members & Invitations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-sky-600" />
            项目成员与角色分配（{members.length}）
          </h2>
          <div className="divide-y divide-slate-100">
            {members.map((m) => (
              <div key={m.id} className="py-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{m.display_name}</div>
                    <div className="text-xs text-slate-500">{m.email}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_ROLES.map((role) => {
                    const active = m.roles.includes(role);
                    return (
                      <button
                        key={role}
                        disabled={!canManageRoles}
                        onClick={() => handleToggleRole(m, role)}
                        className={`px-2.5 py-1 text-xs rounded-full border transition ${
                          active
                            ? "bg-indigo-600 text-white border-indigo-600"
                            : "bg-white text-slate-500 border-slate-200 hover:border-slate-300"
                        } disabled:cursor-default`}
                      >
                        {ROLE_LABELS[role]?.split(" ")[0] || role}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-6">
          {canInvite && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-emerald-600" />
                拉人加入项目（邀请链接）
              </h2>
              <form onSubmit={handleCreateInvite} className="flex flex-wrap gap-2">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                >
                  <option value="contributor">默认角色：参与方 (Contributor)</option>
                  <option value="pm">默认角色：项目经理 (PM)</option>
                  <option value="reviewer">默认角色：验收方 (Reviewer)</option>
                </select>
                <input
                  type="number"
                  min={1}
                  value={inviteMaxUses}
                  onChange={(e) => setInviteMaxUses(e.target.value)}
                  placeholder="次数上限"
                  className="w-24 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <Plus className="w-3.5 h-3.5" />
                  生成链接
                </button>
              </form>
              <div className="space-y-2">
                {invitations.slice(0, 5).map((inv) => (
                  <div
                    key={inv.id}
                    className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="truncate">
                      <div className="font-mono text-slate-800 truncate">{inv.invite_url}</div>
                      <div className="text-slate-500 mt-0.5">
                        角色：{inv.default_roles.join(", ")} · 已用 {inv.use_count}
                        {inv.max_uses ? `/${inv.max_uses}` : ""}
                      </div>
                    </div>
                    <button
                      onClick={() => copyText(inv.id, inv.invite_url)}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100"
                    >
                      {copiedId === inv.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      复制
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Webhooks */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Bell className="w-5 h-5 text-amber-600" />
              Webhook 实时事件推送
            </h2>
            {canManageWebhooks && (
              <form onSubmit={handleCreateWebhook} className="space-y-2">
                <div className="flex gap-2">
                  <input
                    required
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder="名称（如：飞书群/自建Agent）"
                    className="w-40 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    required
                    value={whUrl}
                    onChange={(e) => setWhUrl(e.target.value)}
                    placeholder="https://example.com/webhook"
                    className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs rounded-lg bg-slate-900 text-white hover:bg-slate-800"
                  >
                    添加
                  </button>
                </div>
              </form>
            )}
            <div className="space-y-2">
              {webhooks.length === 0 ? (
                <p className="text-xs text-slate-500">尚未配置外部 Webhook（网页端已默认开启 SSE 实时流刷新）。</p>
              ) : (
                webhooks.map((w) => (
                  <div
                    key={w.id}
                    className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between text-xs"
                  >
                    <div className="truncate">
                      <span className="font-semibold text-slate-800">{w.name}</span>
                      <span className="ml-2 font-mono text-slate-500">{w.target_url}</span>
                    </div>
                    {canManageWebhooks && (
                      <button onClick={() => handleDeleteWebhook(w.id)} className="text-rose-600 ml-2">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
