"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Gauge,
  Link2,
  Loader2,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";

import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { SystemSecurityWarningCode, SystemStatusResponse } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  initialStatus?: SystemStatusResponse | null;
  onStatusLoaded?: (status: SystemStatusResponse) => void;
}

function StatusBadge({
  tone,
  label,
}: {
  tone: "emerald" | "amber" | "rose" | "slate";
  label: string;
}) {
  const styles: Record<typeof tone, string> = {
    emerald: "bg-emerald-50 text-emerald-700 border-emerald-200",
    amber: "bg-amber-50 text-amber-800 border-amber-200",
    rose: "bg-rose-50 text-rose-700 border-rose-200",
    slate: "bg-zinc-100 text-zinc-600 border-zinc-200",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border ${styles[tone]}`}
    >
      {label}
    </span>
  );
}

export default function SystemStatusModal({
  open,
  onClose,
  initialStatus = null,
  onStatusLoaded,
}: Props) {
  const { t, formatDateTime } = useI18n();

  const [status, setStatus] = useState<SystemStatusResponse | null>(initialStatus);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [copiedInstanceId, setCopiedInstanceId] = useState(false);

  useEffect(() => {
    if (initialStatus && !status) {
      setStatus(initialStatus);
    }
  }, [initialStatus, status]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<SystemStatusResponse>("/api/v1/system/status");
      setStatus(res);
      setLastUpdated(new Date().toISOString());
      onStatusLoaded?.(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("system.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [onStatusLoaded, t]);

  useEffect(() => {
    if (!open) return;
    loadStatus();
  }, [open, loadStatus]);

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

  const isDegraded =
    status !== null &&
    (!status.database.connected || (status.pubsub.mode === "redis" && !status.pubsub.connected));
  const warningCount = status?.security.warnings.length ?? 0;

  function renderWarningContent(code: SystemSecurityWarningCode): { label: string; desc: string } {
    switch (code) {
      case "default_jwt_secret":
        return {
          label: t("system.warning.default_jwt_secret.label"),
          desc: t("system.warning.default_jwt_secret.desc"),
        };
      case "demo_enabled":
        return {
          label: t("system.warning.demo_enabled.label"),
          desc: t("system.warning.demo_enabled.desc"),
        };
      case "redis_disconnected":
        return {
          label: t("system.warning.redis_disconnected.label"),
          desc: t("system.warning.redis_disconnected.desc"),
        };
      case "rate_limit_disabled":
        return {
          label: t("system.warning.rate_limit_disabled.label"),
          desc: t("system.warning.rate_limit_disabled.desc"),
        };
      default:
        return {
          label: t("system.warning.unknown.label", { code }),
          desc: t("system.warning.unknown.desc", { code }),
        };
    }
  }

  async function handleCopyInstanceId(instanceId: string) {
    try {
      await navigator.clipboard.writeText(instanceId);
      setCopiedInstanceId(true);
      window.setTimeout(() => setCopiedInstanceId(false), 1800);
    } catch {
      // Ignore clipboard write errors in restricted browser contexts
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="system-status-modal-title"
        className="bg-white rounded-xl shadow-2xl border border-zinc-200 max-w-3xl w-full my-8 overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between gap-4 bg-zinc-50/70">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="system-status-modal-title" className="text-base font-semibold text-zinc-950 truncate">
                {t("system.modalTitle")}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">{t("system.modalSubtitle")}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadStatus}
              disabled={loading}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-950 px-2.5 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              {loading ? t("system.refreshingBtn") : t("system.refreshBtn")}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("system.closeAria")}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/60 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {error && (
            <div className="rounded-xl px-4 py-3 text-xs border bg-rose-50 border-rose-200 text-rose-700 flex items-center justify-between gap-3">
              <span>{error}</span>
              <button
                type="button"
                onClick={loadStatus}
                className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-xs font-medium text-rose-700 hover:bg-rose-100 shrink-0"
              >
                {t("common.retry")}
              </button>
            </div>
          )}

          {loading && !status ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
              <Loader2 className="w-4 h-4 animate-spin text-zinc-900" />
              <span>{t("system.loading")}</span>
            </div>
          ) : status ? (
            <>
              {/* Overall summary bar */}
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  {isDegraded ? (
                    <StatusBadge tone="rose" label={t("system.statusDegraded")} />
                  ) : warningCount > 0 ? (
                    <StatusBadge
                      tone="amber"
                      label={t("system.statusWarning", { count: warningCount })}
                    />
                  ) : (
                    <StatusBadge tone="emerald" label={t("system.statusHealthy")} />
                  )}
                  <span className="text-xs text-zinc-500">
                    {t("system.serviceLabel")}:{" "}
                    <span className="font-mono font-medium text-zinc-900">{status.service}</span>
                  </span>
                  <span className="text-xs text-zinc-500">
                    {t("system.versionLabel")}:{" "}
                    <span className="font-mono font-medium text-zinc-900">v{status.version}</span>
                  </span>
                </div>
                {lastUpdated && (
                  <span className="text-xs font-mono text-zinc-400 tabular-nums">
                    {t("system.lastUpdated", { time: formatDateTime(lastUpdated) })}
                  </span>
                )}
              </div>

              {/* Infrastructure 2x2 Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Database & Alembic Card */}
                <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-8 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
                        <Database className="w-4 h-4" />
                      </div>
                      <h3 className="text-xs font-semibold text-zinc-950">{t("system.dbTitle")}</h3>
                    </div>
                    <StatusBadge
                      tone={status.database.connected ? "emerald" : "rose"}
                      label={
                        status.database.connected
                          ? t("system.dbConnected")
                          : t("system.dbDisconnected")
                      }
                    />
                  </div>
                  <dl className="space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-zinc-500">{t("system.dbDialect")}</dt>
                      <dd className="font-mono font-medium text-zinc-800">
                        {status.database.dialect}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-zinc-500">{t("system.dbAlembic")}</dt>
                      <dd className="font-mono font-medium text-zinc-800">
                        {status.database.alembic_revision || t("system.dbAlembicUnknown")}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* Pub/Sub Multi-Replica Card */}
                <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-8 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
                        <Radio className="w-4 h-4" />
                      </div>
                      <h3 className="text-xs font-semibold text-zinc-950">{t("system.pubsubTitle")}</h3>
                    </div>
                    <StatusBadge
                      tone={status.pubsub.connected ? "emerald" : "amber"}
                      label={
                        status.pubsub.connected
                          ? t("system.pubsubConnected")
                          : t("system.pubsubDisconnected")
                      }
                    />
                  </div>
                  <dl className="space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-zinc-500">{t("system.pubsubMode")}</dt>
                      <dd className="font-medium text-zinc-800">
                        {status.pubsub.mode === "redis"
                          ? t("system.pubsubModeRedis")
                          : t("system.pubsubModeMemory")}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-zinc-500 shrink-0">{t("system.pubsubInstanceId")}</dt>
                      <dd className="flex items-center gap-1.5 min-w-0">
                        <span
                          title={status.pubsub.instance_id}
                          className="font-mono text-zinc-700 truncate max-w-[160px]"
                        >
                          {status.pubsub.instance_id}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyInstanceId(status.pubsub.instance_id)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-zinc-200 text-zinc-600 hover:bg-zinc-50 shrink-0"
                        >
                          {copiedInstanceId ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedInstanceId ? t("common.copied") : t("common.copy")}</span>
                        </button>
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* API Rate Limit Card */}
                <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-8 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
                        <Gauge className="w-4 h-4" />
                      </div>
                      <h3 className="text-xs font-semibold text-zinc-950">
                        {t("system.rateLimitTitle")}
                      </h3>
                    </div>
                    <StatusBadge
                      tone={status.rate_limit.enabled ? "emerald" : "amber"}
                      label={
                        status.rate_limit.enabled
                          ? t("system.rateLimitEnabled")
                          : t("system.rateLimitDisabled")
                      }
                    />
                  </div>
                  <dl className="space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-zinc-500">{t("system.rateLimitBackend")}</dt>
                      <dd className="font-medium text-zinc-800">
                        {status.rate_limit.backend === "redis"
                          ? t("system.rateLimitBackendRedis")
                          : t("system.rateLimitBackendMemory")}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-zinc-500">{t("system.rateLimitDefaultRpm")}</dt>
                      <dd className="font-mono font-medium text-zinc-800 tabular-nums">
                        {t("system.rateLimitRpmUnit", { rpm: status.rate_limit.default_rpm })}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-zinc-500">{t("system.rateLimitAuthRpm")}</dt>
                      <dd className="font-mono font-medium text-zinc-800 tabular-nums">
                        {t("system.rateLimitRpmUnit", { rpm: status.rate_limit.auth_rpm })}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-zinc-500">{t("system.rateLimitWebhookRpm")}</dt>
                      <dd className="font-mono font-medium text-zinc-800 tabular-nums">
                        {t("system.rateLimitRpmUnit", { rpm: status.rate_limit.webhook_rpm })}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* OAuth Configuration Card */}
                <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
                      <Link2 className="w-4 h-4" />
                    </div>
                    <h3 className="text-xs font-semibold text-zinc-950">{t("system.oauthTitle")}</h3>
                  </div>
                  <div className="space-y-2.5 text-xs pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-600 font-medium">{t("system.oauthGithub")}</span>
                      <StatusBadge
                        tone={status.oauth.github_configured ? "emerald" : "slate"}
                        label={
                          status.oauth.github_configured
                            ? t("system.oauthConfigured")
                            : t("system.oauthUnconfigured")
                        }
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-600 font-medium">{t("system.oauthGitlab")}</span>
                      <StatusBadge
                        tone={status.oauth.gitlab_configured ? "emerald" : "slate"}
                        label={
                          status.oauth.gitlab_configured
                            ? t("system.oauthConfigured")
                            : t("system.oauthUnconfigured")
                        }
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Production Security Checks */}
              <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div
                      className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${
                        warningCount > 0
                          ? "bg-amber-50 text-amber-600"
                          : "bg-emerald-50 text-emerald-600"
                      }`}
                    >
                      {warningCount > 0 ? (
                        <ShieldAlert className="w-4 h-4" />
                      ) : (
                        <ShieldCheck className="w-4 h-4" />
                      )}
                    </div>
                    <h3 className="text-xs font-semibold text-zinc-950">
                      {t("system.securityTitle")}
                    </h3>
                  </div>
                  <StatusBadge
                    tone={warningCount > 0 ? "amber" : "emerald"}
                    label={
                      warningCount > 0
                        ? t("system.securityWarningsCount", { count: warningCount })
                        : t("system.statusHealthy")
                    }
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-lg bg-zinc-50 border border-zinc-200/70 px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-zinc-500">{t("system.securityDemoLabel")}</span>
                    <span
                      className={`font-medium ${
                        status.security.demo_enabled ? "text-amber-700" : "text-emerald-700"
                      }`}
                    >
                      {status.security.demo_enabled
                        ? t("system.securityDemoOn")
                        : t("system.securityDemoOff")}
                    </span>
                  </div>
                  <div className="rounded-lg bg-zinc-50 border border-zinc-200/70 px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-zinc-500">{t("system.securityJwtLabel")}</span>
                    <span
                      className={`font-medium ${
                        status.security.using_default_jwt_secret
                          ? "text-amber-700"
                          : "text-emerald-700"
                      }`}
                    >
                      {status.security.using_default_jwt_secret
                        ? t("system.securityJwtDefault")
                        : t("system.securityJwtCustom")}
                    </span>
                  </div>
                  <div className="rounded-lg bg-zinc-50 border border-zinc-200/70 px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-zinc-500">{t("system.securityProxyLabel")}</span>
                    <span className="font-medium text-zinc-700">
                      {status.security.trust_proxy_headers
                        ? t("system.securityProxyOn")
                        : t("system.securityProxyOff")}
                    </span>
                  </div>
                </div>

                {warningCount === 0 ? (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-start gap-2.5 text-xs text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">{t("system.securityPassTitle")}</div>
                      <p className="text-emerald-700 mt-0.5">{t("system.securityPassDesc")}</p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {status.security.warnings.map((code) => {
                      const info = renderWarningContent(code);
                      return (
                        <div
                          key={code}
                          className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs"
                        >
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-amber-900">{info.label}</span>
                              <span className="px-1.5 py-0.5 rounded bg-amber-100/80 text-amber-800 font-mono text-[11px]">
                                {code}
                              </span>
                            </div>
                            <p className="text-amber-800 mt-0.5 leading-relaxed">{info.desc}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
