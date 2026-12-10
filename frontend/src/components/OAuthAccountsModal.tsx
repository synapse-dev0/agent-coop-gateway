"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  Unlink,
  X,
} from "lucide-react";

import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  OAuthAccountsResponse,
  OAuthLinkUrlResponse,
  OAuthProviderInfo,
  OAuthProviderName,
} from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  onAccountsChanged?: () => void;
}

const FALLBACK_PROVIDERS: OAuthProviderInfo[] = [
  { provider: "github", label: "GitHub", configured: false },
  { provider: "gitlab", label: "GitLab", configured: false },
];

function GitHubBrandIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      />
    </svg>
  );
}

function GitLabBrandIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M22.65 14.39L12 22.13 1.35 14.39a.84.84 0 01-.3-.94l1.22-3.78 2.44-7.51A.42.42 0 015.51 2.16l2.44 7.51h8.1l2.44-7.51a.42.42 0 01.8 0l2.44 7.51 1.22 3.78a.84.84 0 01-.3.94z" />
    </svg>
  );
}

export default function OAuthAccountsModal({ open, onClose, onAccountsChanged }: Props) {
  const { t, formatDateTime } = useI18n();

  const [data, setData] = useState<OAuthAccountsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [linkingProvider, setLinkingProvider] = useState<OAuthProviderName | null>(null);
  const [unlinkingProvider, setUnlinkingProvider] = useState<OAuthProviderName | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<OAuthAccountsResponse>("/api/v1/auth/oauth/accounts");
      setData(res);
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("oauth.loadFailed"),
      });
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    loadAccounts();
  }, [open, loadAccounts]);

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

  function getProviderLabel(provider: OAuthProviderName, fallback?: string): string {
    if (provider === "github") return t("oauth.providerGithub");
    if (provider === "gitlab") return t("oauth.providerGitlab");
    return fallback || provider;
  }

  async function handleLink(provider: OAuthProviderName) {
    setFeedback(null);
    setLinkingProvider(provider);
    try {
      const res = await apiFetch<OAuthLinkUrlResponse>(`/api/v1/auth/oauth/${provider}/link-url`, {
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ next: "/" }),
      });
      window.location.href = res.authorize_url;
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("oauth.linkFailed"),
      });
      setLinkingProvider(null);
    }
  }

  async function handleUnlink(provider: OAuthProviderName) {
    const providerLabel = getProviderLabel(provider);
    setFeedback(null);
    setUnlinkingProvider(provider);
    try {
      await apiFetch<void>(`/api/v1/auth/oauth/accounts/${provider}`, { method: "DELETE" });
      setFeedback({
        type: "ok",
        msg: t("oauth.unlinkSuccess", { provider: providerLabel }),
      });
      await loadAccounts();
      onAccountsChanged?.();
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : t("oauth.unlinkFailed"),
      });
    } finally {
      setUnlinkingProvider(null);
    }
  }

  const providers = data?.providers?.length ? data.providers : FALLBACK_PROVIDERS;
  const accounts = data?.accounts ?? [];
  const hasPassword = data?.has_password ?? true;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full my-8 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/70">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-900 truncate">{t("oauth.modalTitle")}</h2>
              <p className="text-xs text-slate-500 mt-0.5">{t("oauth.modalSubtitle")}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadAccounts}
              disabled={loading}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              {t("oauth.refreshBtn")}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("oauth.closeAria")}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-4">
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

          {data && (
            <div
              className={`rounded-xl px-4 py-3 text-xs border flex items-start gap-2.5 ${
                hasPassword
                  ? "bg-slate-50 border-slate-200 text-slate-600"
                  : "bg-amber-50 border-amber-200 text-amber-900"
              }`}
            >
              {hasPassword ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              )}
              <span>{hasPassword ? t("oauth.passwordStatusHas") : t("oauth.passwordStatusOauthOnly")}</span>
            </div>
          )}

          {loading && !data ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
              <span>{t("oauth.loadingAccounts")}</span>
            </div>
          ) : (
            <div className="space-y-3">
              {providers.map((prov) => {
                const account = accounts.find((a) => a.provider === prov.provider);
                const providerLabel = getProviderLabel(prov.provider, prov.label);
                const isLastLoginMethod = !hasPassword && Boolean(account) && accounts.length <= 1;
                const busy = linkingProvider !== null || unlinkingProvider !== null;

                const icon =
                  prov.provider === "gitlab" ? (
                    <GitLabBrandIcon className="w-5 h-5 text-orange-600" />
                  ) : (
                    <GitHubBrandIcon className="w-5 h-5 text-slate-900" />
                  );

                return (
                  <div
                    key={prov.provider}
                    className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                          {icon}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm text-slate-900">{providerLabel}</span>
                            {account ? (
                              <span className="px-2 py-0.5 text-xs rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                                {t("oauth.statusLinked")}
                              </span>
                            ) : prov.configured ? (
                              <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-medium">
                                {t("oauth.statusUnlinked")}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-500 border border-slate-200 font-medium">
                                {t("oauth.statusNotConfigured")}
                              </span>
                            )}
                          </div>
                          {!account && !prov.configured && (
                            <p className="text-xs text-slate-500 mt-1">{t("oauth.unconfiguredCardHint")}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLink(prov.provider)}
                          disabled={!prov.configured || busy}
                          title={!prov.configured ? t("oauth.unconfiguredCardHint") : undefined}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          {linkingProvider === prov.provider
                            ? t("oauth.linkingBtn")
                            : account
                              ? t("oauth.relinkBtn")
                              : t("oauth.linkBtn")}
                        </button>

                        {account && (
                          <button
                            type="button"
                            onClick={() => handleUnlink(prov.provider)}
                            disabled={isLastLoginMethod || busy}
                            title={isLastLoginMethod ? t("oauth.lastLoginGuard") : undefined}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 transition disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                            {unlinkingProvider === prov.provider
                              ? t("oauth.unlinkingBtn")
                              : t("oauth.unlinkBtn")}
                          </button>
                        )}
                      </div>
                    </div>

                    {account && (
                      <div className="rounded-lg bg-slate-50 border border-slate-100 p-3 flex items-center gap-3">
                        {account.avatar_url ? (
                          <img
                            src={account.avatar_url}
                            alt={account.provider_username || providerLabel}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-full border border-slate-200 object-cover shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-indigo-100 text-indigo-700 font-semibold text-xs flex items-center justify-center shrink-0">
                            {(account.provider_username || providerLabel).slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1 text-xs space-y-0.5">
                          <div className="font-medium text-slate-800 truncate">
                            {account.provider_username ? `@${account.provider_username}` : t("oauth.noUsername")}
                            {account.provider_email ? ` · ${account.provider_email}` : ""}
                          </div>
                          <div className="text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>{t("oauth.providerUserId", { id: account.provider_user_id })}</span>
                            <span>{t("oauth.linkedAt", { time: formatDateTime(account.created_at) })}</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {isLastLoginMethod && (
                      <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800 flex items-start gap-2">
                        <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>{t("oauth.lastLoginGuard")}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
