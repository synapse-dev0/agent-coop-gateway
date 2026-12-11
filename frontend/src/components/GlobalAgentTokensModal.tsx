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
import { useI18n, type TranslationKey } from "@/lib/i18n";
import type { AgentToken, AgentTokenCreated, Project } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  projects: Project[];
}

type PresetMode = "full" | "developer" | "readonly" | "custom";
type SnippetTab = "mcp_json" | "codex_toml";

const PERMISSION_KEYS: { key: string; labelKey: TranslationKey }[] = [
  { key: "project:read", labelKey: "globalTokens.perm.project:read" },
  { key: "project:manage", labelKey: "globalTokens.perm.project:manage" },
  { key: "member:invite", labelKey: "globalTokens.perm.member:invite" },
  { key: "member:manage_roles", labelKey: "globalTokens.perm.member:manage_roles" },
  { key: "webhook:manage", labelKey: "globalTokens.perm.webhook:manage" },
  { key: "contract:read", labelKey: "globalTokens.perm.contract:read" },
  { key: "contract:write", labelKey: "globalTokens.perm.contract:write" },
  { key: "task:read", labelKey: "globalTokens.perm.task:read" },
  { key: "task:draft", labelKey: "globalTokens.perm.task:draft" },
  { key: "task:manage", labelKey: "globalTokens.perm.task:manage" },
  { key: "task:publish", labelKey: "globalTokens.perm.task:publish" },
  { key: "task:waive_scope", labelKey: "globalTokens.perm.task:waive_scope" },
  { key: "task:release_lease", labelKey: "globalTokens.perm.task:release_lease" },
  { key: "task:claim", labelKey: "globalTokens.perm.task:claim" },
  { key: "task:submit", labelKey: "globalTokens.perm.task:submit" },
  { key: "task:review", labelKey: "globalTokens.perm.task:review" },
  { key: "task:approve", labelKey: "globalTokens.perm.task:approve" },
  { key: "audit:read", labelKey: "globalTokens.perm.audit:read" },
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

function buildFallbackCodexToml(token: AgentTokenCreated): string {
  return [
    "[mcp_servers.agent_coop_gateway]",
    `url = "${token.mcp_endpoint}"`,
    `http_headers = { Authorization = "Bearer ${token.raw_token}" }`,
  ].join("\n");
}

export default function GlobalAgentTokensModal({ open, onClose, projects }: Props) {
  const { t, formatDateTime } = useI18n();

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
        msg: err instanceof Error ? err.message : t("globalTokens.loadFailed"),
      });
    } finally {
      setLoading(false);
    }
  }, [t]);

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

  const agentTypeOptions = [
    { value: "antigravity", label: "Antigravity" },
    { value: "codex", label: "Codex / Gemini CLI" },
    { value: "claude-code", label: "Claude Code" },
    { value: "cursor", label: "Cursor" },
    { value: "custom", label: t("team.agentTypeCustom") },
  ];

  function formatTimestamp(value: string | null): string {
    if (!value) return t("globalTokens.neverUsed");
    return formatDateTime(value, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function copyText(id: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  async function handleIssueGlobalToken(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = tokenName.trim();
    if (!trimmedName) {
      setFeedback({ type: "err", msg: t("globalTokens.nameRequired") });
      return;
    }
    if (presetMode === "custom" && customPerms.length === 0) {
      setFeedback({ type: "err", msg: t("globalTokens.customPermRequired") });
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
        msg: t("globalTokens.issuedSuccess", { name: created.name }),
      });
      await loadTokens();
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("globalTokens.issueFailed"),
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
      setTokens((prev) => prev.map((tok) => (tok.id === tokenId ? updated : tok)));
      setFeedback({
        type: "ok",
        msg: updated.default_project_name
          ? t("globalTokens.defaultProjectSwitched", { name: updated.default_project_name })
          : t("globalTokens.defaultProjectCleared"),
      });
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("globalTokens.switchProjectFailed"),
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
      setFeedback({ type: "ok", msg: t("globalTokens.revokedOk") });
      await loadTokens();
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("globalTokens.revokeFailed"),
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
      className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-xl shadow-2xl border border-zinc-200 max-w-4xl w-full my-6 overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between gap-4 bg-zinc-50/70">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-950">
                {t("globalTokens.modalTitlePrefix")}{" "}
                <code className="text-zinc-900 bg-zinc-100 border border-zinc-200 px-1.5 py-0.5 rounded text-xs">acgu_</code>
                {t("globalTokens.modalTitleSuffix")}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                {t("globalTokens.modalDescPrefix")}{" "}
                <code className="font-mono text-zinc-800">list_my_projects</code>{" "}
                {t("globalTokens.modalDescMiddle")}{" "}
                <code className="font-mono text-zinc-800">select_project</code>{" "}
                {t("globalTokens.modalDescSuffix")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("globalTokens.closeAria")}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/60 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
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

          {/* Create Global Token Form */}
          <form
            onSubmit={handleIssueGlobalToken}
            className="rounded-xl bg-zinc-50 border border-zinc-200 p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-zinc-950 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-zinc-700" />
                {t("globalTokens.formTitle")}
              </div>
              <span className="text-xs text-zinc-500">{t("globalTokens.tokenPrefixHint")}</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  {t("globalTokens.fieldName")}
                </label>
                <input
                  required
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder={t("globalTokens.fieldNamePlaceholder")}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  {t("globalTokens.fieldAgentType")}
                </label>
                <select
                  value={agentType}
                  onChange={(e) => setAgentType(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-950 focus:border-zinc-900 focus:outline-none"
                >
                  {agentTypeOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  {t("globalTokens.fieldPreset")}
                </label>
                <select
                  value={presetMode}
                  onChange={(e) => setPresetMode(e.target.value as PresetMode)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-950 focus:border-zinc-900 focus:outline-none"
                >
                  <option value="full">{t("globalTokens.presetFull")}</option>
                  <option value="developer">{t("globalTokens.presetDeveloper")}</option>
                  <option value="readonly">{t("globalTokens.presetReadonly")}</option>
                  <option value="custom">{t("globalTokens.presetCustom")}</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  {t("globalTokens.fieldDefaultProject")}
                </label>
                <select
                  value={defaultProjectId}
                  onChange={(e) => setDefaultProjectId(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-950 focus:border-zinc-900 focus:outline-none"
                >
                  <option value="">{t("globalTokens.noDefaultProject")}</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {presetMode === "custom" && (
              <div className="rounded-xl bg-white border border-zinc-200 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-700">{t("globalTokens.customPermsHint")}</span>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setCustomPerms(PERMISSION_KEYS.map((p) => p.key))}
                      className="px-2 py-0.5 rounded border border-zinc-200 hover:bg-zinc-50 text-zinc-600"
                    >
                      {t("globalTokens.selectAll")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomPerms(DEVELOPER_PERMS)}
                      className="px-2 py-0.5 rounded border border-zinc-200 hover:bg-zinc-50 text-zinc-600"
                    >
                      {t("globalTokens.selectDev")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomPerms(READONLY_PERMS)}
                      className="px-2 py-0.5 rounded border border-zinc-200 hover:bg-zinc-50 text-zinc-600"
                    >
                      {t("globalTokens.selectReadonly")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomPerms([])}
                      className="px-2 py-0.5 rounded border border-zinc-200 hover:bg-zinc-50 text-zinc-600"
                    >
                      {t("globalTokens.clearAll")}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  {PERMISSION_KEYS.map((perm) => {
                    const label = t(perm.labelKey);
                    return (
                      <label
                        key={perm.key}
                        title={label}
                        className="flex items-start gap-2 rounded-lg border border-zinc-200 px-2.5 py-1.5 cursor-pointer hover:bg-zinc-50"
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
                          className="mt-0.5 rounded border-zinc-300 accent-zinc-900"
                        />
                        <div className="min-w-0">
                          <div className="font-mono text-zinc-800">{perm.key}</div>
                          <div className="text-[11px] text-zinc-500 truncate">{label}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs text-zinc-500">{t("globalTokens.securityPrinciple")}</span>
              <button
                type="submit"
                disabled={submitting}
                className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50 transition"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {submitting ? t("globalTokens.issuing") : t("globalTokens.issueBtn")}
              </button>
            </div>
          </form>

          {/* Newly Minted Token Showcase */}
          {newlyCreatedToken && (
            <div className="rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-emerald-400">
                  {t("globalTokens.mintedBanner", { name: newlyCreatedToken.name })}
                </div>
                <button
                  type="button"
                  onClick={() => setNewlyCreatedToken(null)}
                  className="text-xs text-zinc-400 hover:text-white shrink-0"
                >
                  {t("team.collapse")}
                </button>
              </div>

              <div className="text-xs flex items-center justify-between gap-2 bg-zinc-900 rounded-lg px-3 py-2 border border-zinc-800">
                <code className="break-all text-amber-300 font-mono">{newlyCreatedToken.raw_token}</code>
                <button
                  type="button"
                  onClick={() => copyText("global-raw-tok", newlyCreatedToken.raw_token)}
                  className="ml-2 shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-100"
                >
                  {copiedId === "global-raw-tok" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedId === "global-raw-tok" ? t("common.copied") : t("team.copyToken")}
                </button>
              </div>

              {/* Dual-Format Config Tabs */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg bg-zinc-900 p-1 border border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setSnippetTab("mcp_json")}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition ${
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
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition inline-flex items-center gap-1 ${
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
                      onClick={() => copyText("global-mcp-json", mcpJsonText)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white"
                    >
                      {copiedId === "global-mcp-json" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === "global-mcp-json" ? t("common.copied") : t("team.copyMcpJson")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => copyText("global-codex-toml", codexTomlText)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white"
                    >
                      {copiedId === "global-codex-toml" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === "global-codex-toml" ? t("common.copied") : t("team.copyCodexToml")}
                    </button>
                  )}
                </div>

                <pre className="rounded-lg bg-zinc-900 border border-zinc-800 p-3 text-xs font-mono overflow-x-auto text-emerald-300">
                  {snippetTab === "mcp_json" ? mcpJsonText : codexTomlText}
                </pre>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-300 pt-2 border-t border-zinc-800">
                <div className="flex items-center gap-2 flex-wrap">
                  <span>{t("team.restApiEntry")}</span>
                  <code className="text-zinc-100 bg-zinc-900 border border-zinc-800 px-2 py-0.5 rounded font-mono">
                    {newlyCreatedToken.rest_api_base}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText("global-rest-api", newlyCreatedToken.rest_api_base)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                  >
                    {copiedId === "global-rest-api" ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    {copiedId === "global-rest-api" ? t("common.copied") : t("globalTokens.copyRestEntry")}
                  </button>
                </div>
                <span className="text-zinc-400">
                  Header: <code className="text-zinc-200 font-mono">Authorization: Bearer &lt;Token&gt;</code>
                </span>
              </div>
            </div>
          )}

          {/* Existing Global Tokens List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-950">
                {t("globalTokens.listTitle", { count: tokens.length })}
              </h3>
              <button
                type="button"
                onClick={loadTokens}
                disabled={loading}
                className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-950 px-2.5 py-1 rounded-lg border border-zinc-200 hover:bg-zinc-50 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                {t("common.refresh")}
              </button>
            </div>

            {loading && tokens.length === 0 ? (
              <div className="space-y-2">
                {[1, 2].map((n) => (
                  <div key={n} className="h-16 rounded-xl bg-zinc-100 animate-pulse" />
                ))}
              </div>
            ) : tokens.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-xs text-zinc-500">
                {t("globalTokens.emptyListPrefix")} <code className="font-mono">acgu_</code>{" "}
                {t("globalTokens.emptyListSuffix")}
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl overflow-hidden">
                {tokens.map((tok) => {
                  const hasUnknownDefault =
                    Boolean(tok.default_project_id) &&
                    !projects.some((p) => p.id === tok.default_project_id);

                  return (
                    <div
                      key={tok.id}
                      className={`p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs ${
                        tok.is_revoked ? "bg-zinc-50/80 opacity-75" : "bg-white"
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-zinc-950">{tok.name}</span>
                          <span className="px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-zinc-700 font-medium">
                            {tok.agent_type}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200/80">
                            {t("globalTokens.globalScopeBadge")}
                          </span>
                          <code className="text-zinc-500 font-mono">{tok.token_prefix}...</code>
                          {tok.permission_overrides ? (
                            <span
                              title={tok.permission_overrides.join(", ")}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200"
                            >
                              <Shield className="w-3 h-3" />
                              {t("globalTokens.narrowedBadge", { count: tok.permission_overrides.length })}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Shield className="w-3 h-3" />
                              {t("globalTokens.fullPermsBadge")}
                            </span>
                          )}
                          {tok.is_revoked && (
                            <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                              {t("team.revokedBadge")}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-4 text-zinc-500 flex-wrap font-mono text-[11px] tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-zinc-400" />
                            {t("globalTokens.lastUsed", { time: formatTimestamp(tok.last_used_at) })}
                          </span>
                          <span>{t("globalTokens.createdAt", { time: formatTimestamp(tok.created_at) })}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-zinc-500">{t("globalTokens.defaultProjectLabel")}</span>
                          <select
                            aria-label={t("globalTokens.switchProjectAria", { name: tok.name })}
                            disabled={tok.is_revoked || updatingTokenId === tok.id}
                            value={tok.default_project_id || ""}
                            onChange={(e) => handleSwitchDefaultProject(tok.id, e.target.value)}
                            className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-800 max-w-52 disabled:bg-zinc-100 disabled:text-zinc-400 focus:border-zinc-900 focus:outline-none"
                          >
                            <option value="">{t("globalTokens.noDefaultOption")}</option>
                            {hasUnknownDefault && tok.default_project_id && (
                              <option value={tok.default_project_id}>
                                {tok.default_project_name || tok.default_project_id}
                              </option>
                            )}
                            {projects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {!tok.is_revoked && (
                          <button
                            type="button"
                            disabled={revokingTokenId === tok.id}
                            onClick={() => handleRevokeToken(tok.id)}
                            className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-700 hover:underline px-2 py-1 rounded disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {revokingTokenId === tok.id ? t("globalTokens.revoking") : t("team.revokeToken")}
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
