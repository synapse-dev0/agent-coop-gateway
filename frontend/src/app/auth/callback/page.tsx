"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, Bot, CheckCircle2, Loader2, XCircle } from "lucide-react";

import { apiFetch, getStoredToken, setAuthSession } from "@/lib/api";
import { LanguageToggle, useI18n } from "@/lib/i18n";
import type { User } from "@/lib/types";

type CallbackStatus = "exchanging" | "success" | "error";

interface ExchangeResponse {
  access_token: string;
  user: User;
}

const exchangePromiseCache = new Map<string, Promise<ExchangeResponse>>();

function getSafeNextPath(raw: string | null): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return "/";
  }
  return trimmed;
}

function exchangeOAuthTicket(ticket: string): Promise<ExchangeResponse> {
  const existing = exchangePromiseCache.get(ticket);
  if (existing) return existing;

  const promise = apiFetch<ExchangeResponse>(
    "/api/v1/auth/oauth/exchange",
    {
      method: "POST",
      credentials: "include",
      body: JSON.stringify({ ticket }),
    },
    false
  );
  exchangePromiseCache.set(ticket, promise);
  return promise;
}

export default function OAuthCallbackPage() {
  const router = useRouter();
  const { t } = useI18n();

  const [status, setStatus] = useState<CallbackStatus>("exchanging");
  const [mode, setMode] = useState<"login" | "link">("login");
  const [provider, setProvider] = useState<string>("");
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [hasSession, setHasSession] = useState(false);

  useEffect(() => {
    let active = true;
    setHasSession(Boolean(getStoredToken()));

    const params = new URLSearchParams(window.location.search);
    const ticket = params.get("ticket")?.trim() || "";
    const error = params.get("error")?.trim() || "";
    const rawMode = params.get("mode")?.trim() || "";
    const rawProvider = params.get("provider")?.trim().toLowerCase() || "";
    const safeNext = getSafeNextPath(params.get("next"));

    setMode(rawMode === "link" ? "link" : "login");
    setProvider(rawProvider);

    if (error) {
      setErrorCode(error);
      setStatus("error");
      return;
    }

    if (!ticket) {
      setErrorCode("missing_ticket");
      setStatus("error");
      return;
    }

    exchangeOAuthTicket(ticket)
      .then((res) => {
        if (!active) return;
        setAuthSession(res.access_token, res.user);
        setStatus("success");
        router.replace(safeNext);
      })
      .catch((err) => {
        if (!active) return;
        setErrorCode("exchange_failed");
        setErrorDetail(err instanceof Error ? err.message : null);
        setStatus("error");
      });

    return () => {
      active = false;
    };
  }, [router]);

  const providerLabel =
    provider === "github"
      ? t("oauth.providerGithub")
      : provider === "gitlab"
        ? t("oauth.providerGitlab")
        : "OAuth";

  function resolveErrorMessage(): string {
    switch (errorCode) {
      case "invalid_state":
        return t("oauth.callbackErrorInvalidState");
      case "oauth_denied":
        return t("oauth.callbackErrorDenied", { provider: providerLabel });
      case "already_linked":
        return t("oauth.callbackErrorAlreadyLinked", { provider: providerLabel });
      case "provider_error":
        return t("oauth.callbackErrorProvider", { provider: providerLabel });
      case "missing_ticket":
        return t("oauth.callbackErrorMissingTicket");
      case "exchange_failed":
        return errorDetail || t("oauth.callbackErrorExchange");
      default:
        return t("oauth.callbackErrorUnknown", { code: errorCode || "unknown" });
    }
  }

  const preferHome = mode === "link" || hasSession;

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-8">
        <div className="flex items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <span className="font-bold text-slate-900 text-sm">{t("common.appName")}</span>
          </div>
          <LanguageToggle />
        </div>

        {status === "exchanging" && (
          <div className="text-center py-6 space-y-3">
            <div className="mx-auto h-12 w-12 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
            <h1 className="text-lg font-bold text-slate-900">
              {mode === "link" ? t("oauth.callbackTitleLink") : t("oauth.callbackTitle")}
            </h1>
            <p className="text-sm text-slate-500">{t("oauth.callbackExchanging")}</p>
          </div>
        )}

        {status === "success" && (
          <div className="text-center py-6 space-y-3">
            <div className="mx-auto h-12 w-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h1 className="text-lg font-bold text-slate-900">
              {mode === "link" ? t("oauth.callbackTitleLink") : t("oauth.callbackTitle")}
            </h1>
            <p className="text-sm text-emerald-700">
              {mode === "link" && provider
                ? t("oauth.callbackLinkSuccess", { provider: providerLabel })
                : t("oauth.callbackSuccess")}
            </p>
          </div>
        )}

        {status === "error" && (
          <div className="text-center py-2 space-y-4">
            <div className="mx-auto h-12 w-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center">
              <XCircle className="w-7 h-7" />
            </div>
            <h1 className="text-lg font-bold text-slate-900">{t("oauth.callbackErrorTitle")}</h1>
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700 text-left">
              {resolveErrorMessage()}
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => router.replace("/login")}
                className={`flex-1 py-2.5 px-4 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-1.5 transition ${
                  preferHome
                    ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    : "bg-indigo-600 text-white hover:bg-indigo-700"
                }`}
              >
                <ArrowLeft className="w-4 h-4" />
                {t("oauth.callbackBackLogin")}
              </button>
              <button
                type="button"
                onClick={() => router.replace("/")}
                className={`flex-1 py-2.5 px-4 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-1.5 transition ${
                  preferHome
                    ? "bg-indigo-600 text-white hover:bg-indigo-700"
                    : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {t("oauth.callbackBackHome")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
