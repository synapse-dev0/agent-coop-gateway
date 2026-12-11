"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Bot, Lock, ShieldCheck, Sparkles, UserCheck } from "lucide-react";

import SystemFlowDiagram from "@/components/SystemFlowDiagram";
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
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#fafafa]">
      {/* Left Interactive System Mental-Model Showcase */}
      <section className="lg:col-span-7 bg-engineering-grid border-b lg:border-b-0 lg:border-r border-zinc-200 px-6 py-8 sm:px-10 lg:px-12 lg:py-12 flex flex-col justify-between gap-8">
        <div className="max-w-2xl mx-auto lg:mx-0 w-full space-y-6">
          {/* Brand Header */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-lg bg-zinc-900 text-white flex items-center justify-center shadow-xs shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-semibold tracking-tight text-zinc-950">
                  {t("common.appName")}
                </div>
                <div className="text-xs text-zinc-500">{t("login.subtitle")}</div>
              </div>
            </div>
            <div className="lg:hidden">
              <LanguageToggle />
            </div>
          </div>

          {/* Clear Value Proposition */}
          <div className="space-y-3 pt-1">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-950 leading-snug">
              {t("login.heroTitle")}
            </h1>
            <p className="text-sm text-zinc-600 leading-relaxed max-w-xl">
              {t("login.heroDesc")}
            </p>
          </div>

          {/* Interactive 3-Stage Flow Diagram */}
          <SystemFlowDiagram />
        </div>

        {/* 3 Engineering Pillars */}
        <div className="max-w-2xl mx-auto lg:mx-0 w-full grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
          <div className="rounded-lg border border-zinc-200 bg-white/85 px-3.5 py-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              <Bot className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
              <span>{t("login.trustByoaTitle")}</span>
            </div>
            <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">{t("login.trustByoaDesc")}</p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white/85 px-3.5 py-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>{t("login.trustScopeTitle")}</span>
            </div>
            <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">{t("login.trustScopeDesc")}</p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white/85 px-3.5 py-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              <UserCheck className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
              <span>{t("login.trustAuditTitle")}</span>
            </div>
            <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">{t("login.trustAuditDesc")}</p>
          </div>
        </div>
      </section>

      {/* Right Authentication Panel */}
      <section className="lg:col-span-5 bg-white px-6 py-8 sm:px-10 lg:px-12 flex flex-col justify-center">
        <div className="w-full max-w-sm mx-auto space-y-6">
          <div className="hidden lg:flex justify-end">
            <LanguageToggle />
          </div>

          <div className="flex rounded-lg bg-zinc-100 border border-zinc-200/80 p-1 text-sm font-medium">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError("");
              }}
              className={`flex-1 py-1.5 rounded-md transition text-xs font-medium ${
                mode === "login"
                  ? "bg-white text-zinc-950 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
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
              className={`flex-1 py-1.5 rounded-md transition text-xs font-medium ${
                mode === "register"
                  ? "bg-white text-zinc-950 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              {t("login.tabRegister")}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" && (
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  {t("login.displayNameLabel")}
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={t("login.displayNamePlaceholder")}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("login.emailLabel")}</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t("login.emailPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("login.passwordLabel")}</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("login.passwordPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || demoLoading || oauthRedirecting !== null}
              className="w-full py-2.5 rounded-lg bg-zinc-900 text-white font-medium text-sm hover:bg-zinc-800 transition disabled:opacity-50"
            >
              {loading
                ? t("login.submitting")
                : mode === "login"
                  ? t("login.submitLogin")
                  : t("login.submitRegister")}
            </button>
          </form>

          <div className="flex items-center gap-3 text-xs text-zinc-400">
            <div className="h-px flex-1 bg-zinc-200" />
            <span>{t("oauth.divider")}</span>
            <div className="h-px flex-1 bg-zinc-200" />
          </div>

          <div className="space-y-2">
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
                  <GitHubBrandIcon className="w-4 h-4 text-zinc-900 shrink-0" />
                );

              if (!item.configured) {
                return (
                  <button
                    key={item.provider}
                    type="button"
                    disabled
                    title={t("oauth.notConfiguredHint", { provider: providerLabel })}
                    className="w-full py-2 px-3.5 rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-400 text-xs font-medium inline-flex items-center justify-between gap-2 cursor-not-allowed"
                  >
                    <span className="inline-flex items-center gap-2">
                      <span className="opacity-50">{icon}</span>
                      <span>{t("oauth.continueWith", { provider: providerLabel })}</span>
                    </span>
                    <span className="px-2 py-0.5 text-[11px] rounded-md bg-zinc-200/70 text-zinc-500 font-medium">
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
                  className="w-full py-2 px-3.5 rounded-lg border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50 hover:border-zinc-400 text-xs font-medium transition inline-flex items-center justify-center gap-2 disabled:opacity-50"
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
            <div className="rounded-xl border border-zinc-200 bg-zinc-50/90 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-zinc-600 leading-relaxed">
                <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                <span>{t("login.demoCardDesc")}</span>
              </div>
              <button
                type="button"
                onClick={handleDemoQuickLogin}
                disabled={loading || demoLoading || oauthRedirecting !== null}
                className="w-full py-2 px-3.5 rounded-lg border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-100 font-medium text-xs transition inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shadow-2xs"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                {demoLoading ? t("login.demoPreparing") : t("login.demoButton")}
              </button>
            </div>
          )}

          <div className="pt-2 border-t border-zinc-100 flex items-start gap-2 text-xs text-zinc-500 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{t("login.footerNote")}</span>
          </div>
        </div>
      </section>
    </div>
  );
}

function LoginFallback() {
  const { t } = useI18n();
  return <div className="min-h-screen flex items-center justify-center bg-[#fafafa] text-xs text-zinc-500">{t("common.loading")}</div>;
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginForm />
    </Suspense>
  );
}
