"use client";

import Link from "next/link";
import { useState } from "react";
import { Bot, Check, Copy, Globe, KeyRound, Plus, Terminal, Trash2, UserPlus, Users } from "lucide-react";

import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  AgentToken,
  AgentTokenCreated,
  Invitation,
  Member,
  Project,
} from "@/lib/types";

interface Props {
  project: Project;
  members: Member[];
  invitations: Invitation[];
  tokens: AgentToken[];
  onRefresh: () => Promise<void>;
}

const ALL_ROLES = ["owner", "pm", "contributor", "reviewer"];

const AGENT_TYPE_LABELS: Record<string, string> = {
  "claude-code": "Claude Code",
  cursor: "Cursor",
  antigravity: "Antigravity",
  codex: "Codex / Gemini CLI",
  custom: "Custom",
};

export default function TeamAgentsTab({
  project,
  members,
  invitations,
  tokens,
  onRefresh,
}: Props) {
  const { t, getRoleLabel } = useI18n();

  const canInvite = project.my_permissions.includes("member:invite");
  const canManageRoles = project.my_permissions.includes("member:manage_roles");

  const [subTab, setSubTab] = useState<"members" | "ai">("members");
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

  const activeTokensCount = tokens.filter((tok) => !tok.is_revoked).length;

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

  return (
    <div className="space-y-6">
      {/* Sub-navigation switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-xl border border-zinc-200 bg-zinc-100/80 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setSubTab("members")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition ${
              subTab === "members"
                ? "bg-white text-zinc-950 shadow-xs"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>{t("team.tabMembers")}</span>
            <span className="text-[11px] font-mono text-zinc-400 tabular-nums">{members.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("ai")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition ${
              subTab === "ai"
                ? "bg-white text-zinc-950 shadow-xs"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span>{t("team.tabAiKeys")}</span>
            <span className="text-[11px] font-mono text-zinc-400 tabular-nums">{activeTokensCount}</span>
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

      {subTab === "members" ? (
        <div className={`grid grid-cols-1 ${canInvite ? "lg:grid-cols-2" : ""} gap-6`}>
          <div className="bg-white rounded-xl border border-zinc-200 p-6 space-y-4">
            <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
              <Users className="w-4 h-4 text-zinc-700" />
              {t("team.membersTitle", { count: members.length })}
            </h2>
            <div className="divide-y divide-zinc-100">
              {members.map((m) => (
                <div key={m.id} className="py-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-zinc-950">{m.display_name}</div>
                      <div className="text-xs text-zinc-500">{m.email}</div>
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
                          className={`px-2.5 py-1 text-xs rounded-md border transition font-medium ${
                            active
                              ? "bg-zinc-900 text-white border-zinc-900"
                              : "bg-white text-zinc-500 border-zinc-200 hover:border-zinc-300"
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

          {canInvite && (
            <div className="bg-white rounded-xl border border-zinc-200 p-6 space-y-4 h-fit">
              <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-emerald-600" />
                {t("team.inviteSectionTitle")}
              </h2>
              <form onSubmit={handleCreateInvite} className="flex flex-wrap gap-2">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs bg-white text-zinc-900"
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
                  className="w-24 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-mono"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t("team.generateInviteBtn")}
                </button>
              </form>
              <div className="space-y-2">
                {invitations.slice(0, 5).map((inv) => (
                  <div
                    key={inv.id}
                    className="rounded-lg bg-zinc-50 border border-zinc-200 p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="truncate">
                      <div className="font-mono text-zinc-800 truncate">{inv.invite_url}</div>
                      <div className="text-zinc-500 mt-0.5 tabular-nums">
                        {t("team.inviteMeta", {
                          roles: inv.default_roles.map((r) => getRoleLabel(r, true)).join(", "),
                          used: inv.use_count,
                          max: inv.max_uses ? `/${inv.max_uses}` : "",
                        })}
                      </div>
                    </div>
                    <button
                      onClick={() => copyText(inv.id, inv.invite_url)}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-zinc-200 hover:bg-zinc-100 text-zinc-700"
                    >
                      {copiedId === inv.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === inv.id ? t("common.copied") : t("common.copy")}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* AI Assistants Connection Tab */
        <div className="bg-white rounded-xl border border-zinc-200 p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
                <Bot className="w-4 h-4 text-zinc-700" />
                {t("team.agentCenterTitle")}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">{t("team.agentCenterDesc")}</p>
            </div>
            <Link
              href="/"
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-50 border border-zinc-200 text-xs text-zinc-700 font-medium hover:bg-zinc-100 transition"
            >
              <Globe className="w-3.5 h-3.5" />
              {t("team.goGlobalConfig")}
            </Link>
          </div>

          <form onSubmit={handleIssueToken} className="rounded-xl bg-zinc-50/70 border border-zinc-200 p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                required
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder={t("team.tokenNamePlaceholder")}
                className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
              <select
                value={agentType}
                onChange={(e) => setAgentType(e.target.value)}
                className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-950 focus:border-zinc-900 focus:outline-none"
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
                className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-950 focus:border-zinc-900 focus:outline-none"
              >
                <option value="full">{t("team.narrowFull")}</option>
                <option value="readonly">{t("team.narrowReadonly")}</option>
                <option value="custom">{t("team.narrowCustom")}</option>
              </select>
            </div>

            {narrowMode === "custom" && (
              <div className="flex flex-wrap gap-1.5 pt-1 text-xs">
                {project.my_permissions.map((p) => (
                  <label
                    key={p}
                    className="inline-flex items-center gap-1.5 bg-white border border-zinc-200 rounded-md px-2 py-1 cursor-pointer hover:border-zinc-300"
                  >
                    <input
                      type="checkbox"
                      checked={customPerms.includes(p)}
                      onChange={(e) =>
                        setCustomPerms((prev) =>
                          e.target.checked ? [...prev, p] : prev.filter((item) => item !== p)
                        )
                      }
                      className="accent-zinc-900"
                    />
                    <span className="font-mono text-[11px] text-zinc-800">{p}</span>
                  </label>
                ))}
              </div>
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 transition"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {t("team.issueTokenBtn")}
            </button>
          </form>

          {/* Newly minted token & MCP JSON snippet */}
          {newlyCreatedToken && (
            <div className="rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-emerald-400">
                  {t("team.tokenIssuedSuccess", { name: newlyCreatedToken.name })}
                </div>
                <button
                  onClick={() => setNewlyCreatedToken(null)}
                  className="text-xs text-zinc-400 hover:text-white shrink-0"
                >
                  {t("team.collapse")}
                </button>
              </div>
              <div className="text-xs flex items-center justify-between bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2">
                <code className="break-all text-amber-300 font-mono">{newlyCreatedToken.raw_token}</code>
                <button
                  onClick={() => copyText("raw-tok", newlyCreatedToken.raw_token)}
                  className="ml-2 shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                >
                  {copiedId === "raw-tok" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedId === "raw-tok" ? t("common.copied") : t("team.copyToken")}
                </button>
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="inline-flex rounded-lg bg-zinc-900 p-1 border border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setSnippetTab("mcp_json")}
                      className={`px-3 py-1 rounded-md font-medium transition ${
                        snippetTab === "mcp_json"
                          ? "bg-zinc-100 text-zinc-950"
                          : "text-zinc-300 hover:text-white"
                      }`}
                    >
                      {t("team.mcpJsonTab")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSnippetTab("codex_toml")}
                      className={`px-3 py-1 rounded-md font-medium transition inline-flex items-center gap-1 ${
                        snippetTab === "codex_toml"
                          ? "bg-zinc-100 text-zinc-950"
                          : "text-zinc-300 hover:text-white"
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
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-white"
                    >
                      {copiedId === "mcp-json" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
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
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-white"
                    >
                      {copiedId === "codex-toml" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedId === "codex-toml" ? t("common.copied") : t("team.copyCodexToml")}
                    </button>
                  )}
                </div>
                <pre className="rounded-lg bg-zinc-900 border border-zinc-800 p-3 text-xs font-mono overflow-x-auto text-emerald-300">
                  {snippetTab === "mcp_json"
                    ? JSON.stringify(newlyCreatedToken.mcp_config_snippet, null, 2)
                    : newlyCreatedToken.codex_toml_snippet?.trim() ||
                      `[mcp_servers.agent_coop_gateway]\nurl = "${newlyCreatedToken.mcp_endpoint}"\nhttp_headers = { Authorization = "Bearer ${newlyCreatedToken.raw_token}" }`}
                </pre>
              </div>
              <div className="text-xs text-zinc-400">
                {t("team.restApiEntry")}
                <code className="text-zinc-200 font-mono">{newlyCreatedToken.rest_api_base}</code> (Header:{" "}
                <code className="text-zinc-200 font-mono">Authorization: Bearer &lt;Token&gt;</code>)
              </div>
            </div>
          )}

          {/* Active Tokens list */}
          <div className="divide-y divide-zinc-100">
            {tokens.length === 0 ? (
              <p className="text-xs text-zinc-500 py-2">{t("team.noTokens")}</p>
            ) : (
              tokens.map((tok) => (
                <div key={tok.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        tok.is_revoked ? "bg-zinc-300" : "bg-emerald-500"
                      }`}
                    />
                    <span className="font-semibold text-zinc-950">{tok.name}</span>
                    <span className="px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-zinc-700 font-medium">
                      {AGENT_TYPE_LABELS[tok.agent_type] || tok.agent_type}
                    </span>
                    <code className="font-mono text-zinc-500">{tok.token_prefix}…</code>
                    <span className="text-zinc-400">{t("team.tokenOwner", { name: tok.user_display_name })}</span>
                    {tok.permission_overrides ? (
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200/80 text-amber-800 tabular-nums">
                        {t("team.narrowedCount", { count: tok.effective_permissions.length })}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-zinc-50 border border-zinc-200 text-zinc-600">
                        {t("team.agentPermsFull")}
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-md border font-medium ${
                        tok.is_revoked
                          ? "bg-rose-50 border-rose-200 text-rose-700"
                          : "bg-emerald-50 border-emerald-200 text-emerald-700"
                      }`}
                    >
                      {tok.is_revoked ? t("team.agentStatusRevoked") : t("team.agentStatusActive")}
                    </span>
                  </div>
                  {!tok.is_revoked && (
                    <button
                      onClick={() => handleRevokeToken(tok.id)}
                      className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-700 hover:underline"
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
      )}
    </div>
  );
}
