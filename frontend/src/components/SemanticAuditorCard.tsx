"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  PlugZap,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";

import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  AuditorConfig,
  AuditorConfigUpsert,
  AuditorProvider,
  AuditorTestResult,
  Project,
} from "@/lib/types";

interface Props {
  project: Project;
  onConfigChange?: (config: AuditorConfig) => void;
}

/**
 * Bilingual BYOK Semantic Auditor configuration card for OverviewTab.
 */
export default function SemanticAuditorCard({ project, onConfigChange }: Props) {
  const { locale, t, formatDateTime } = useI18n();
  const canManage = project.my_permissions.includes("project:manage");

  const [expanded, setExpanded] = useState(false);
  const [config, setConfig] = useState<AuditorConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<AuditorProvider>("heuristic");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [model, setModel] = useState("gpt-4o-mini");
  const [apiKey, setApiKey] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [clearApiKey, setClearApiKey] = useState(false);
  const [timeoutSeconds, setTimeoutSeconds] = useState(20);
  const [autoAuditPublish, setAutoAuditPublish] = useState(false);
  const [autoAuditSubmissions, setAutoAuditSubmissions] = useState(true);

  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [testResult, setTestResult] = useState<AuditorTestResult | null>(null);

  const applyConfigToForm = useCallback(
    (data: AuditorConfig) => {
      setConfig(data);
      setEnabled(data.enabled);
      setProvider(data.provider === "openai_compatible" ? "openai_compatible" : "heuristic");
      setBaseUrl(data.base_url || "https://api.openai.com/v1");
      setModel(data.model || "gpt-4o-mini");
      setTimeoutSeconds(Number(data.timeout_seconds || 20));
      setAutoAuditPublish(Boolean(data.auto_audit_task_publish));
      setAutoAuditSubmissions(Boolean(data.auto_audit_submissions));
      setApiKey("");
      setClearApiKey(false);
      onConfigChange?.(data);
    },
    [onConfigChange]
  );

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const data = await apiFetch<AuditorConfig>(`/api/v1/projects/${project.id}/auditor/config`);
      applyConfigToForm(data);
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("auditor.loadFailed"),
      });
    } finally {
      setLoading(false);
    }
  }, [applyConfigToForm, project.id, t]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFeedback(null);
    setTestResult(null);

    apiFetch<AuditorConfig>(`/api/v1/projects/${project.id}/auditor/config`)
      .then((data) => {
        if (!active) return;
        applyConfigToForm(data);
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          type: "err",
          msg: err instanceof Error ? err.message : t("auditor.loadFailed"),
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applyConfigToForm, project.id, t]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    setFeedback(null);
    setTestResult(null);

    const normalizedUrl = baseUrl.trim() || "https://api.openai.com/v1";
    if (provider === "openai_compatible" && !/^https?:\/\//i.test(normalizedUrl)) {
      setFeedback({ type: "err", msg: t("auditor.invalidBaseUrl") });
      return;
    }

    const parsedTimeout = Number(timeoutSeconds);
    if (!Number.isFinite(parsedTimeout) || parsedTimeout < 3 || parsedTimeout > 120) {
      setFeedback({ type: "err", msg: t("auditor.invalidTimeout") });
      return;
    }

    const payload: AuditorConfigUpsert = {
      enabled,
      provider,
      base_url: normalizedUrl,
      model: model.trim() || "gpt-4o-mini",
      timeout_seconds: Math.round(parsedTimeout),
      auto_audit_task_publish: autoAuditPublish,
      auto_audit_submissions: autoAuditSubmissions,
    };

    const trimmedKey = apiKey.trim();
    if (clearApiKey) {
      payload.clear_api_key = true;
    } else if (trimmedKey) {
      payload.api_key = trimmedKey;
    }

    setSaving(true);
    try {
      const saved = await apiFetch<AuditorConfig>(`/api/v1/projects/${project.id}/auditor/config`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      applyConfigToForm(saved);
      setFeedback({ type: "ok", msg: t("auditor.saveOk") });
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("auditor.saveFailed"),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection() {
    if (!canManage) return;
    setFeedback(null);
    setTestResult(null);
    setTesting(true);
    try {
      const res = await apiFetch<AuditorTestResult>(`/api/v1/projects/${project.id}/auditor/test`, {
        method: "POST",
        body: JSON.stringify({ lang: locale }),
      });
      setTestResult(res);
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("auditor.testErrorFallback"),
      });
    } finally {
      setTesting(false);
    }
  }

  const isEnabled = config?.enabled ?? enabled;

  return (
    <div className={`bg-white rounded-xl border border-zinc-200 p-6 ${expanded ? "space-y-5" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-zinc-700" />
            {t("auditor.title")}
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">{t("auditor.subtitle")}</p>
        </div>

        <div className="flex items-center gap-2">
          {isEnabled ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
              <ShieldCheck className="w-3.5 h-3.5" />
              {t("auditor.statusEnabled")}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-zinc-100 text-zinc-600 border border-zinc-200">
              {t("auditor.statusDisabled")}
            </span>
          )}
          {expanded && (
            <button
              type="button"
              onClick={() => void loadConfig()}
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

      {testResult && (
        <div
          className={`rounded-xl px-4 py-3 text-xs border flex items-start gap-2 ${
            testResult.ok
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          )}
          <span>
            {t(testResult.ok ? "auditor.testOk" : "auditor.testFailed", {
              provider: testResult.provider,
              model: testResult.model,
              latency: testResult.latency_ms,
              message: testResult.message,
            })}
          </span>
        </div>
      )}

      {loading ? (
        <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-4 py-6 text-center text-xs text-zinc-500">
          {t("auditor.loading")}
        </div>
      ) : canManage ? (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-4 space-y-4">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="mt-0.5 rounded border-zinc-300 accent-zinc-900"
              />
              <div>
                <div className="text-xs font-semibold text-zinc-950">{t("auditor.enableLabel")}</div>
                <div className="text-xs text-zinc-500">{t("auditor.enableHint")}</div>
              </div>
            </label>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-zinc-700">{t("auditor.providerLabel")}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setProvider("heuristic")}
                  className={`text-left rounded-xl border p-3.5 transition ${
                    provider === "heuristic"
                      ? "border-zinc-900 bg-white ring-1 ring-zinc-900"
                      : "border-zinc-200 bg-white hover:border-zinc-300"
                  }`}
                >
                  <div className="text-xs font-semibold text-zinc-950">{t("auditor.providerHeuristic")}</div>
                  <p className="text-[11px] text-zinc-600 mt-1 leading-relaxed">
                    {t("auditor.providerHeuristicDesc")}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setProvider("openai_compatible")}
                  className={`text-left rounded-xl border p-3.5 transition ${
                    provider === "openai_compatible"
                      ? "border-zinc-900 bg-white ring-1 ring-zinc-900"
                      : "border-zinc-200 bg-white hover:border-zinc-300"
                  }`}
                >
                  <div className="text-xs font-semibold text-zinc-950">{t("auditor.providerOpenai")}</div>
                  <p className="text-[11px] text-zinc-600 mt-1 leading-relaxed">
                    {t("auditor.providerOpenaiDesc")}
                  </p>
                </button>
              </div>
            </div>

            {provider === "openai_compatible" && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    {t("auditor.baseUrlLabel")}
                  </label>
                  <input
                    required
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={t("auditor.baseUrlPlaceholder")}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    {t("auditor.modelLabel")}
                  </label>
                  <input
                    required
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={t("auditor.modelPlaceholder")}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div className="md:col-span-2 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-zinc-700 flex items-center gap-1">
                      <KeyRound className="w-3.5 h-3.5 text-zinc-500" />
                      {t("auditor.apiKeyLabel")}
                    </label>
                    {config?.has_api_key ? (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-mono">
                        {t("auditor.apiKeyStoredHint", { hint: config.api_key_hint || "****" })}
                      </span>
                    ) : (
                      <span className="text-[11px] text-zinc-400">{t("auditor.apiKeyNotSet")}</span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showApiKey ? "text" : "password"}
                      value={apiKey}
                      onChange={(e) => {
                        setApiKey(e.target.value);
                        if (e.target.value.trim()) {
                          setClearApiKey(false);
                        }
                      }}
                      autoComplete="new-password"
                      placeholder={
                        config?.has_api_key
                          ? t("auditor.apiKeyPlaceholderKeep")
                          : t("auditor.apiKeyPlaceholderNew")
                      }
                      className="w-full rounded-lg border border-zinc-300 bg-white pl-3 pr-9 py-2 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((prev) => !prev)}
                      aria-label={showApiKey ? t("auditor.hideApiKey") : t("auditor.showApiKey")}
                      title={showApiKey ? t("auditor.hideApiKey") : t("auditor.showApiKey")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700"
                    >
                      {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {config?.has_api_key && (
                    <label className="inline-flex items-center gap-2 text-xs text-rose-700 cursor-pointer pt-0.5">
                      <input
                        type="checkbox"
                        checked={clearApiKey}
                        onChange={(e) => {
                          setClearApiKey(e.target.checked);
                          if (e.target.checked) {
                            setApiKey("");
                          }
                        }}
                        className="rounded border-zinc-300 accent-rose-600"
                      />
                      <span>
                        {clearApiKey ? t("auditor.clearApiKeyMarked") : t("auditor.clearApiKeyLabel")}
                      </span>
                    </label>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    {t("auditor.timeoutLabel")}
                  </label>
                  <input
                    type="number"
                    min={3}
                    max={120}
                    value={timeoutSeconds}
                    onChange={(e) => setTimeoutSeconds(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>
            )}

            {provider === "heuristic" && (
              <div className="max-w-xs">
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  {t("auditor.timeoutLabel")}
                </label>
                <input
                  type="number"
                  min={3}
                  max={120}
                  value={timeoutSeconds}
                  onChange={(e) => setTimeoutSeconds(Number(e.target.value))}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs font-mono"
                />
              </div>
            )}

            <div className="pt-2 border-t border-zinc-200 space-y-2">
              <div className="text-xs font-semibold text-zinc-700">{t("auditor.autoTriggersTitle")}</div>
              <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3 text-xs text-zinc-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoAuditPublish}
                    onChange={(e) => setAutoAuditPublish(e.target.checked)}
                    className="rounded border-zinc-300 accent-zinc-900"
                  />
                  <span>{t("auditor.autoPublishLabel")}</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoAuditSubmissions}
                    onChange={(e) => setAutoAuditSubmissions(e.target.checked)}
                    className="rounded border-zinc-300 accent-zinc-900"
                  />
                  <span>{t("auditor.autoSubmissionLabel")}</span>
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-mono text-zinc-400">
              {config?.updated_at ? t("auditor.updatedAt", { time: formatDateTime(config.updated_at) }) : ""}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={testing || saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
              >
                {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5 text-zinc-700" />}
                {testing ? t("auditor.testingBtn") : t("auditor.testBtn")}
              </button>
              <button
                type="submit"
                disabled={saving || testing}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                {saving ? t("common.saving") : t("auditor.saveBtn")}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-4 py-3 text-xs text-zinc-600">
            {t("auditor.readonlyHint")}
          </div>
          {config && (
            <div className="rounded-xl border border-zinc-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-zinc-500">{t("auditor.summaryProvider")}</div>
                <div className="font-semibold text-zinc-900 mt-0.5">
                  {config.provider === "openai_compatible"
                    ? t("auditor.providerOpenai")
                    : t("auditor.providerHeuristic")}
                </div>
              </div>
              {config.provider === "openai_compatible" && (
                <>
                  <div>
                    <div className="text-zinc-500">{t("auditor.summaryModel")}</div>
                    <div className="font-mono font-semibold text-zinc-900 mt-0.5">{config.model}</div>
                  </div>
                  <div>
                    <div className="text-zinc-500">{t("auditor.summaryEndpoint")}</div>
                    <div className="font-mono text-zinc-800 mt-0.5 truncate" title={config.base_url}>
                      {config.base_url}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">{t("auditor.apiKeyLabel")}</div>
                    <div className="font-mono text-zinc-800 mt-0.5">
                      {config.has_api_key ? config.api_key_hint || "****" : t("auditor.apiKeyNotSet")}
                    </div>
                  </div>
                </>
              )}
              <div>
                <div className="text-zinc-500">{t("auditor.summaryTimeout")}</div>
                <div className="font-semibold text-zinc-900 mt-0.5 tabular-nums">
                  {t("auditor.summaryTimeoutSeconds", { seconds: config.timeout_seconds })}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">{t("auditor.summaryAutoPublish")}</div>
                <div className="font-semibold text-zinc-900 mt-0.5">
                  {config.auto_audit_task_publish ? t("auditor.on") : t("auditor.off")}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">{t("auditor.summaryAutoSubmission")}</div>
                <div className="font-semibold text-zinc-900 mt-0.5">
                  {config.auto_audit_submissions ? t("auditor.on") : t("auditor.off")}
                </div>
              </div>
              {config.updated_at && (
                <div className="sm:col-span-2 lg:col-span-3 text-[11px] font-mono text-zinc-400 pt-1 border-t border-zinc-100">
                  {t("auditor.updatedAt", { time: formatDateTime(config.updated_at) })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
        </>
      )}
    </div>
  );
}
