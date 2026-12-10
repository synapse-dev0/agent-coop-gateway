"use client";

import Link from "next/link";
import { useState } from "react";
import { Bell, Bot, Check, Copy, Globe, KeyRound, Plus, Terminal, Trash2, UserPlus, Users } from "lucide-react";

import CliQuickstartCard from "@/components/CliQuickstartCard";
import GitHubIntegrationCard from "@/components/GitHubIntegrationCard";
import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  AgentToken,
  AgentTokenCreated,
  Invitation,
  Member,
  Project,
  WebhookItem,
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
  const { t, getRoleLabel } = useI18n();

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
      setFeedback({ type: "ok", msg: t("team.inviteCreated", { code: inv.code }) });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("team.inviteFailed") });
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
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("team.roleUpdateFailed") });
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
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("team.tokenIssueFailed") });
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
      setFeedback({ type: "ok", msg: t("team.webhookAdded") });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("team.webhookAddFailed") });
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
            {t("team.agentCenterTitle")}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">{t("team.agentCenterDesc")}</p>
        </div>

        <div className="rounded-xl bg-indigo-50/70 border border-indigo-200/80 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <div className="space-y-1 text-slate-700">
            <div className="font-semibold text-indigo-950 flex items-center gap-1.5">
              <Globe className="w-4 h-4 text-indigo-600 shrink-0" />
              {t("team.tokenScopeCalloutTitle")}
            </div>
            <p className="text-slate-600 leading-relaxed">
              {t("team.tokenScopeCalloutPrefix")}
              <strong className="text-slate-900">{t("team.tokenScopeCalloutSingle")}</strong>
              {t("team.tokenScopeCalloutMiddle")}
              <strong className="text-slate-900">{t("team.tokenScopeCalloutGlobal")}</strong>
              {t("team.tokenScopeCalloutSuffix")}
            </p>
          </div>
          <Link
            href="/"
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-indigo-200 text-indigo-700 font-medium hover:bg-indigo-50 transition"
          >
            <Globe className="w-3.5 h-3.5" />
            {t("team.goGlobalConfig")}
          </Link>
        </div>

        <form onSubmit={handleIssueToken} className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              required
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder={t("team.tokenNamePlaceholder")}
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
              <option value="custom">{t("team.agentTypeCustom")}</option>
            </select>
            <select
              value={narrowMode}
              onChange={(e) => setNarrowMode(e.target.value as "full" | "readonly" | "custom")}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="full">{t("team.narrowFull")}</option>
              <option value="readonly">{t("team.narrowReadonly")}</option>
              <option value="custom">{t("team.narrowCustom")}</option>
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
            {t("team.issueTokenBtn")}
          </button>
        </form>

        {/* Newly minted token & MCP JSON snippet */}
        {newlyCreatedToken && (
          <div className="rounded-2xl bg-indigo-950 text-slate-100 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-emerald-300">
                {t("team.tokenIssuedSuccess", { name: newlyCreatedToken.name })}
              </div>
              <button
                onClick={() => setNewlyCreatedToken(null)}
                className="text-xs text-slate-400 hover:text-white shrink-0"
              >
                {t("team.collapse")}
              </button>
            </div>
            <div className="text-xs flex items-center justify-between bg-slate-900 rounded-lg px-3 py-2">
              <code className="break-all text-amber-300">{newlyCreatedToken.raw_token}</code>
              <button
                onClick={() => copyText("raw-tok", newlyCreatedToken.raw_token)}
                className="ml-2 shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700"
              >
                {copiedId === "raw-tok" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === "raw-tok" ? t("common.copied") : t("team.copyToken")}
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
                    {t("team.mcpJsonTab")}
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
                    {t("team.codexTomlTab")}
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
                    {copiedId === "mcp-json" ? t("common.copied") : t("team.copyMcpJson")}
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
                    {copiedId === "codex-toml" ? t("common.copied") : t("team.copyCodexToml")}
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
              {t("team.restApiEntry")}
              <code className="text-slate-200">{newlyCreatedToken.rest_api_base}</code>（Header:{" "}
              <code className="text-slate-200">Authorization: Bearer &lt;Token&gt;</code>）
            </div>
          </div>
        )}

        {/* Active Tokens list */}
        <div className="divide-y divide-slate-100">
          {tokens.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">{t("team.noTokens")}</p>
          ) : (
            tokens.map((tok) => (
              <div key={tok.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-900">{tok.name}</span>
                  <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">{tok.agent_type}</span>
                  <code className="text-slate-500">{tok.token_prefix}...</code>
                  <span className="text-slate-400">{t("team.tokenOwner", { name: tok.user_display_name })}</span>
                  {tok.permission_overrides && (
                    <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800">
                      {t("team.narrowedCount", { count: tok.effective_permissions.length })}
                    </span>
                  )}
                  {tok.is_revoked && (
                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700">{t("team.revokedBadge")}</span>
                  )}
                </div>
                {!tok.is_revoked && (
                  <button
                    onClick={() => handleRevokeToken(tok.id)}
                    className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t("team.revokeToken")}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* coop-cli Quickstart Card */}
      <CliQuickstartCard project={project} />

      {/* GitHub Repository & CI Gate Integration */}
      <GitHubIntegrationCard project={project} />

      {/* Members & Invitations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-sky-600" />
            {t("team.membersTitle", { count: members.length })}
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
                        {getRoleLabel(role, true)}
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
                {t("team.inviteSectionTitle")}
              </h2>
              <form onSubmit={handleCreateInvite} className="flex flex-wrap gap-2">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                >
                  <option value="contributor">{t("team.inviteDefaultContributor")}</option>
                  <option value="pm">{t("team.inviteDefaultPm")}</option>
                  <option value="reviewer">{t("team.inviteDefaultReviewer")}</option>
                </select>
                <input
                  type="number"
                  min={1}
                  value={inviteMaxUses}
                  onChange={(e) => setInviteMaxUses(e.target.value)}
                  placeholder={t("team.inviteMaxUsesPlaceholder")}
                  className="w-24 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t("team.generateInviteBtn")}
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
                        {t("team.inviteMeta", {
                          roles: inv.default_roles.map((r) => getRoleLabel(r, true)).join(", "),
                          used: inv.use_count,
                          max: inv.max_uses ? `/${inv.max_uses}` : "",
                        })}
                      </div>
                    </div>
                    <button
                      onClick={() => copyText(inv.id, inv.invite_url)}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100"
                    >
                      {copiedId === inv.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedId === inv.id ? t("common.copied") : t("common.copy")}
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
              {t("team.webhookTitle")}
            </h2>
            {canManageWebhooks && (
              <form onSubmit={handleCreateWebhook} className="space-y-2">
                <div className="flex gap-2">
                  <input
                    required
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder={t("team.webhookNamePlaceholder")}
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
                    {t("team.webhookAddBtn")}
                  </button>
                </div>
              </form>
            )}
            <div className="space-y-2">
              {webhooks.length === 0 ? (
                <p className="text-xs text-slate-500">{t("team.noWebhooks")}</p>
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
