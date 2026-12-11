"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileCode2,
  GitBranch,
  KeyRound,
  Link2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Webhook,
} from "lucide-react";

import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { GitIntegration, GitIntegrationUpsertPayload, Project } from "@/lib/types";

interface Props {
  project: Project;
}

const REPO_NAME_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Bilingual GitHub repository & CI gate configuration card for TeamAgentsTab.
 */
export default function GitHubIntegrationCard({ project }: Props) {
  const { t, formatDateTime } = useI18n();
  const canManage = project.my_permissions.includes("project:manage");

  const [expanded, setExpanded] = useState(false);
  const [integration, setIntegration] = useState<GitIntegration | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const [repoFullName, setRepoFullName] = useState("");
  const [defaultBaseBranch, setDefaultBaseBranch] = useState("main");
  const [isActive, setIsActive] = useState(true);
  const [autoCreateSubmission, setAutoCreateSubmission] = useState(true);

  const [oneTimeSecret, setOneTimeSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const applyIntegrationToForm = useCallback((data: GitIntegration | null) => {
    setIntegration(data);
    if (data) {
      setRepoFullName(data.repo_full_name);
      setDefaultBaseBranch(data.default_base_branch || "main");
      setIsActive(data.is_active);
      setAutoCreateSubmission(data.auto_create_submission);
    } else {
      setRepoFullName("");
      setDefaultBaseBranch("main");
      setIsActive(true);
      setAutoCreateSubmission(true);
    }
  }, []);

  const loadIntegration = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<GitIntegration | null>(
        `/api/v1/projects/${project.id}/integrations/github`
      );
      applyIntegrationToForm(data);
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("github.loadFailed"),
      });
    } finally {
      setLoading(false);
    }
  }, [applyIntegrationToForm, project.id, t]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFeedback(null);
    setOneTimeSecret(null);
    setConfirmDisconnect(false);

    apiFetch<GitIntegration | null>(`/api/v1/projects/${project.id}/integrations/github`)
      .then((data) => {
        if (!active) return;
        applyIntegrationToForm(data);
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          type: "err",
          msg: err instanceof Error ? err.message : t("github.loadFailed"),
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applyIntegrationToForm, project.id, t]);

  function copyText(id: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    setFeedback(null);

    const normalizedRepo = repoFullName.trim();
    const normalizedBranch = defaultBaseBranch.trim() || "main";
    if (!REPO_NAME_PATTERN.test(normalizedRepo)) {
      setFeedback({ type: "err", msg: t("github.repoInvalid") });
      return;
    }

    setSaving(true);
    try {
      const payload: GitIntegrationUpsertPayload = {
        repo_full_name: normalizedRepo,
        default_base_branch: normalizedBranch,
        is_active: isActive,
        auto_create_submission: autoCreateSubmission,
        rotate_secret: false,
      };
      const saved = await apiFetch<GitIntegration>(
        `/api/v1/projects/${project.id}/integrations/github`,
        {
          method: "PUT",
          body: JSON.stringify(payload),
        }
      );
      applyIntegrationToForm(saved);
      if (saved.raw_webhook_secret) {
        setOneTimeSecret(saved.raw_webhook_secret);
      }
      setConfirmDisconnect(false);
      setFeedback({ type: "ok", msg: t("github.saveOk") });
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("github.saveFailed"),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleRotateSecret() {
    if (!canManage || !integration) return;
    setFeedback(null);

    const normalizedRepo = repoFullName.trim() || integration.repo_full_name;
    const normalizedBranch = defaultBaseBranch.trim() || integration.default_base_branch || "main";
    if (!REPO_NAME_PATTERN.test(normalizedRepo)) {
      setFeedback({ type: "err", msg: t("github.repoInvalid") });
      return;
    }

    setRotating(true);
    try {
      const payload: GitIntegrationUpsertPayload = {
        repo_full_name: normalizedRepo,
        default_base_branch: normalizedBranch,
        is_active: isActive,
        auto_create_submission: autoCreateSubmission,
        rotate_secret: true,
      };
      const updated = await apiFetch<GitIntegration>(
        `/api/v1/projects/${project.id}/integrations/github`,
        {
          method: "PUT",
          body: JSON.stringify(payload),
        }
      );
      applyIntegrationToForm(updated);
      setOneTimeSecret(updated.raw_webhook_secret ?? null);
      setFeedback({ type: "ok", msg: t("github.rotateOk") });
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("github.rotateFailed"),
      });
    } finally {
      setRotating(false);
    }
  }

  async function handleDisconnect() {
    if (!canManage || !integration) return;
    setFeedback(null);
    setDisconnecting(true);
    try {
      await apiFetch<void>(`/api/v1/projects/${project.id}/integrations/github`, {
        method: "DELETE",
      });
      applyIntegrationToForm(null);
      setOneTimeSecret(null);
      setConfirmDisconnect(false);
      setFeedback({ type: "ok", msg: t("github.disconnectOk") });
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("github.disconnectFailed"),
      });
    } finally {
      setDisconnecting(false);
    }
  }

  const statusBadge = !integration ? (
    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-zinc-100 text-zinc-600 border border-zinc-200">
      {t("github.statusUnconfigured")}
    </span>
  ) : integration.is_active ? (
    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
      <ShieldCheck className="w-3.5 h-3.5" />
      {t("github.statusActive")}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">
      {t("github.statusPaused")}
    </span>
  );

  return (
    <div className={`bg-white rounded-xl border border-zinc-200 p-6 ${expanded ? "space-y-5" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
            <Webhook className="w-4 h-4 text-zinc-700" />
            {t("github.title")}
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">{t("github.subtitle")}</p>
        </div>

        <div className="flex items-center gap-2">
          {statusBadge}
          {expanded && (
            <button
              type="button"
              onClick={() => void loadIntegration()}
              disabled={loading}
              title={t("common.refresh")}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              {t("common.refresh")}
            </button>
          )}
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {expanded ? t("common.collapseConfig") : t("common.expandConfig")}
          </button>
        </div>
      </div>

      {expanded && (
        <>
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

      {loading ? (
        <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-4 py-6 text-center text-xs text-zinc-500">
          {t("github.loading")}
        </div>
      ) : (
        <>
          {/* One-time raw webhook secret display */}
          {oneTimeSecret && (
            <div className="rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-100 p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-emerald-400">{t("github.rawSecretBannerTitle")}</div>
                  <p className="text-xs text-zinc-300 mt-0.5">{t("github.rawSecretBannerHint")}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setOneTimeSecret(null)}
                  className="text-xs text-zinc-400 hover:text-white shrink-0"
                >
                  {t("github.dismissSecret")}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs">
                <code className="font-mono text-amber-300 break-all">{oneTimeSecret}</code>
                <button
                  type="button"
                  onClick={() => copyText("raw-gh-secret", oneTimeSecret)}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-100"
                >
                  {copiedId === "raw-gh-secret" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedId === "raw-gh-secret" ? t("common.copied") : t("github.copySecret")}
                </button>
              </div>
            </div>
          )}

          {/* Management form or read-only banner */}
          {canManage ? (
            <form onSubmit={handleSave} className="rounded-xl bg-zinc-50 border border-zinc-200 p-4 space-y-3.5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    {t("github.repoLabel")}
                  </label>
                  <input
                    required
                    value={repoFullName}
                    onChange={(e) => setRepoFullName(e.target.value)}
                    placeholder={t("github.repoPlaceholder")}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    {t("github.baseBranchLabel")}
                  </label>
                  <input
                    required
                    value={defaultBaseBranch}
                    onChange={(e) => setDefaultBaseBranch(e.target.value)}
                    placeholder={t("github.baseBranchPlaceholder")}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3 text-xs text-zinc-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="rounded border-zinc-300 accent-zinc-900"
                  />
                  <span>{t("github.isActiveLabel")}</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateSubmission}
                    onChange={(e) => setAutoCreateSubmission(e.target.checked)}
                    className="rounded border-zinc-300 accent-zinc-900"
                  />
                  <span>{t("github.autoSubmitLabel")}</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    {saving ? t("common.saving") : integration ? t("github.updateBtn") : t("github.saveBtn")}
                  </button>

                  {integration && (
                    <button
                      type="button"
                      onClick={() => void handleRotateSecret()}
                      disabled={rotating}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {rotating ? t("github.rotatingBtn") : t("github.rotateSecretBtn")}
                    </button>
                  )}
                </div>

                {integration &&
                  (confirmDisconnect ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-rose-700">{t("github.disconnectPrompt")}</span>
                      <button
                        type="button"
                        onClick={() => void handleDisconnect()}
                        disabled={disconnecting}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white font-medium hover:bg-rose-700 disabled:opacity-50"
                      >
                        {disconnecting ? t("github.disconnectingBtn") : t("github.confirmDisconnectBtn")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDisconnect(false)}
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-300 bg-white text-zinc-600 hover:bg-zinc-50"
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnect(true)}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-rose-200 text-rose-700 bg-white hover:bg-rose-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {t("github.disconnectBtn")}
                    </button>
                  ))}
              </div>
            </form>
          ) : !integration ? (
            <div className="rounded-xl border border-dashed border-zinc-300 px-4 py-6 text-center text-xs text-zinc-500">
              {t("github.unconfiguredReadonly")}
            </div>
          ) : (
            <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-4 py-3 text-xs text-zinc-600">
              {t("github.readonlyHint")}
            </div>
          )}

          {/* Configured integration details, webhook URL, delivery status, and Actions YAML */}
          {integration && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-50 border border-zinc-200 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <a
                    href={`https://github.com/${integration.repo_full_name}`}
                    target="_blank"
                    rel="noreferrer"
                    title={t("github.openRepo")}
                    className="inline-flex items-center gap-1 font-mono font-semibold text-zinc-900 hover:underline"
                  >
                    {integration.repo_full_name}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <span className="inline-flex items-center gap-1 text-zinc-600">
                    <GitBranch className="w-3.5 h-3.5 text-zinc-400" />
                    <code className="font-mono text-zinc-800">{integration.default_base_branch}</code>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md border font-medium ${
                      integration.auto_create_submission
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-zinc-100 text-zinc-600 border-zinc-200"
                    }`}
                  >
                    {integration.auto_create_submission
                      ? t("github.autoSubmitEnabled")
                      : t("github.autoSubmitDisabled")}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-zinc-200 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-800">{t("github.webhookUrlLabel")}</span>
                    <button
                      type="button"
                      onClick={() => copyText("gh-webhook-url", integration.webhook_url)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-medium"
                    >
                      {copiedId === "gh-webhook-url" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === "gh-webhook-url" ? t("common.copied") : t("github.copyWebhookUrl")}
                    </button>
                  </div>
                  <code className="block rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-200 px-3 py-2 font-mono break-all">
                    {integration.webhook_url}
                  </code>
                </div>

                <div className="rounded-xl border border-zinc-200 p-3.5 space-y-2">
                  <div className="font-semibold text-zinc-800">{t("github.secretPreviewLabel")}</div>
                  <code className="block rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 px-3 py-2 font-mono">
                    {integration.webhook_secret_preview}
                  </code>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">{t("github.webhookConfigHint")}</p>
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-zinc-600">
                  <Clock className="w-3.5 h-3.5 text-zinc-400" />
                  <span>{t("github.lastDeliveryLabel")}</span>
                  <span className="font-medium text-zinc-800 tabular-nums">
                    {integration.last_delivery_at
                      ? formatDateTime(integration.last_delivery_at)
                      : t("github.neverDelivered")}
                  </span>
                </div>
                {integration.last_event_summary && (
                  <div className="text-zinc-600">
                    <span>{t("github.lastEventLabel")}</span>
                    <code className="font-mono text-zinc-800">{integration.last_event_summary}</code>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-zinc-200 p-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-zinc-950 flex items-center gap-1.5">
                      <FileCode2 className="w-4 h-4 text-zinc-700" />
                      {t("github.workflowTitle")}
                    </div>
                    <p className="text-[11px] text-zinc-500 mt-0.5">{t("github.workflowDesc")}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText("gh-actions-yaml", integration.github_actions_yaml)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800"
                  >
                    {copiedId === "gh-actions-yaml" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedId === "gh-actions-yaml" ? t("common.copied") : t("github.copyWorkflow")}
                  </button>
                </div>
                <pre className="rounded-lg bg-zinc-950 border border-zinc-800 text-emerald-300 p-3 text-[11px] leading-relaxed font-mono overflow-x-auto max-h-72 overflow-y-auto">
                  {integration.github_actions_yaml}
                </pre>
              </div>
            </div>
          )}
        </>
      )}
        </>
      )}
    </div>
  );
}
