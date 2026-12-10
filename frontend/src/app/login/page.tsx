"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Bot, ShieldCheck, Sparkles } from "lucide-react";

import { apiFetch, getApiBase, setAuthSession } from "@/lib/api";
import { LanguageToggle, useI18n } from "@/lib/i18n";
import type {
  OAuthProviderInfo,
  OAuthProviderName,
  OAuthProvidersResponse,
  User,
} from "@/lib/types";

const DEFAULT_OAUTH_PROVIDERS: OAuthProviderInfo[] = [
  { provider: "github", label: "GitHub", configured: false },
  { provider: "gitlab", label: "GitLab", configured: false },
];

function sanitizeNextPath(raw: string | null): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return "/";
  }
  return trimmed;
}

function GitHubBrandIcon({ className = "w-4 h-4" }: { className?: string }) {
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

function GitLabBrandIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M22.65 14.39L12 22.13 1.35 14.39a.84.84 0 01-.3-.94l1.22-3.78 2.44-7.51A.42.42 0 015.51 2.16l2.44 7.51h8.1l2.44-7.51a.42.42 0 01.8 0l2.44 7.51 1.22 3.78a.84.84 0 01-.3.94z" />
    </svg>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextUrl = sanitizeNextPath(searchParams.get("next"));
  const { locale, t } = useI18n();

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoEnabled, setDemoEnabled] = useState(true);
  const [oauthProviders, setOauthProviders] = useState<OAuthProviderInfo[]>(DEFAULT_OAUTH_PROVIDERS);
  const [oauthRedirecting, setOauthRedirecting] = useState<OAuthProviderName | null>(null);

  useEffect(() => {
    apiFetch<{ enabled: boolean }>("/api/v1/demos/status", {}, false)
      .then((res) => setDemoEnabled(res.enabled))
      .catch(() => {});
    apiFetch<OAuthProvidersResponse>("/api/v1/auth/oauth/providers", {}, false)
      .then((res) => {
        if (Array.isArray(res?.providers) && res.providers.length > 0) {
          setOauthProviders(res.providers);
        }
      })
      .catch(() => {});
  }, []);

  function handleOAuthLogin(provider: OAuthProviderName) {
    setError("");
    setOauthRedirecting(provider);
    window.location.href = `${getApiBase()}/api/v1/auth/oauth/${provider}/authorize?next=${encodeURIComponent(nextUrl)}`;
  }

  async function handleDemoQuickLogin() {
    setError("");
    setDemoLoading(true);
    try {
      const res = await apiFetch<{ access_token: string; user: User }>(
        `/api/v1/demos/quick-login?lang=${locale}`,
        { method: "POST" },
        false
      );
      setAuthSession(res.access_token, res.user);
      router.push(nextUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("login.demoErrorFallback"));
    } finally {
      setDemoLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/api/v1/auth/login" : "/api/v1/auth/register";
      const body =
        mode === "login"
          ? { email, password }
          : { email, display_name: displayName, password };
      const res = await apiFetch<{ access_token: string; user: User }>(
        endpoint,
        { method: "POST", body: JSON.stringify(body) },
        false
      );
      setAuthSession(res.access_token, res.user);
      router.push(nextUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("login.submitErrorFallback"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-8">
        <div className="flex items-start justify-between gap-3 mb-6">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-md shrink-0">
              <Bot className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">{t("common.appName")}</h1>
              <p className="text-xs text-slate-500">{t("login.subtitle")}</p>
            </div>
          </div>
          <LanguageToggle />
        </div>

        <div className="flex rounded-lg bg-slate-100 p-1 mb-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError("");
            }}
            className={`flex-1 py-2 rounded-md transition ${
              mode === "login" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {t("login.tabLogin")}
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setError("");
            }}
            className={`flex-1 py-2 rounded-md transition ${
              mode === "register" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {t("login.tabRegister")}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "register" && (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                {t("login.displayNameLabel")}
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={t("login.displayNamePlaceholder")}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">{t("login.emailLabel")}</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("login.emailPlaceholder")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">{t("login.passwordLabel")}</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t("login.passwordPlaceholder")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            />
          </div>

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || demoLoading || oauthRedirecting !== null}
            className="w-full py-2.5 rounded-lg bg-indigo-600 text-white font-medium text-sm hover:bg-indigo-700 transition disabled:opacity-50"
          >
            {loading
              ? t("login.submitting")
              : mode === "login"
                ? t("login.submitLogin")
                : t("login.submitRegister")}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
          <div className="h-px flex-1 bg-slate-200" />
          <span>{t("oauth.divider")}</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        <div className="space-y-2.5">
          {oauthProviders.map((item) => {
            const providerLabel =
              item.provider === "github"
                ? t("oauth.providerGithub")
                : item.provider === "gitlab"
                  ? t("oauth.providerGitlab")
                  : item.label;
            const icon =
              item.provider === "gitlab" ? (
                <GitLabBrandIcon className="w-4 h-4 text-orange-600 shrink-0" />
              ) : (
                <GitHubBrandIcon className="w-4 h-4 text-slate-800 shrink-0" />
              );

            if (!item.configured) {
              return (
                <button
                  key={item.provider}
                  type="button"
                  disabled
                  title={t("oauth.notConfiguredHint", { provider: providerLabel })}
                  className="w-full py-2.5 px-4 rounded-lg border border-slate-200 bg-slate-50 text-slate-400 text-sm font-medium inline-flex items-center justify-between gap-2 cursor-not-allowed"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <span className="opacity-50">{icon}</span>
                    <span>{t("oauth.continueWith", { provider: providerLabel })}</span>
                  </span>
                  <span className="px-2 py-0.5 text-[11px] rounded-full bg-slate-200/80 text-slate-500 font-medium">
                    {t("oauth.notConfigured")}
                  </span>
                </button>
              );
            }

            return (
              <button
                key={item.provider}
                type="button"
                onClick={() => handleOAuthLogin(item.provider)}
                disabled={loading || demoLoading || oauthRedirecting !== null}
                className="w-full py-2.5 px-4 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-400 text-sm font-medium transition inline-flex items-center justify-center gap-2.5 disabled:opacity-50"
              >
                {icon}
                <span>
                  {oauthRedirecting === item.provider
                    ? t("oauth.linkingBtn")
                    : t("oauth.continueWith", { provider: providerLabel })}
                </span>
              </button>
            );
          })}
        </div>

        {demoEnabled && (
          <>
            <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
              <div className="h-px flex-1 bg-slate-200" />
              <span>{t("login.or")}</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>

            <button
              type="button"
              onClick={handleDemoQuickLogin}
              disabled={loading || demoLoading || oauthRedirecting !== null}
              className="w-full py-2.5 px-4 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 text-white font-medium text-sm hover:from-amber-600 hover:to-orange-600 transition shadow-sm inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {demoLoading ? t("login.demoPreparing") : t("login.demoButton")}
            </button>
          </>
        )}

        <div className="mt-6 pt-5 border-t border-slate-100 flex items-start gap-2 text-xs text-slate-500">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span>{t("login.footerNote")}</span>
        </div>
      </div>
    </div>
  );
}

function LoginFallback() {
  const { t } = useI18n();
  return <div className="min-h-screen flex items-center justify-center">{t("common.loading")}</div>;
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginForm />
    </Suspense>
  );
}
