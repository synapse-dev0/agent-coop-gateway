"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FolderPlus,
  Globe,
  KeyRound,
  Link2,
  LogOut,
  ShieldAlert,
  Sparkles,
  Target,
  X,
} from "lucide-react";

import GlobalAgentTokensModal from "@/components/GlobalAgentTokensModal";
import NotificationBell from "@/components/NotificationBell";
import OAuthAccountsModal from "@/components/OAuthAccountsModal";
import SystemStatusModal from "@/components/SystemStatusModal";
import {
  RATE_LIMITED_EVENT,
  apiFetch,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
} from "@/lib/api";
import { LanguageToggle, useI18n } from "@/lib/i18n";
import type {
  Project,
  RateLimitedEventDetail,
  SystemStatusResponse,
  User,
} from "@/lib/types";

export default function HomePage() {
  const router = useRouter();
  const { locale, t, getRoleLabel } = useI18n();

  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [goal, setGoal] = useState("");
  const [successCriteria, setSuccessCriteria] = useState("");
  const [constraintsText, setConstraintsText] = useState("");
  const [requireHumanPublish, setRequireHumanPublish] = useState(false);
  const [requireHumanAccept, setRequireHumanAccept] = useState(false);
  const [leaseAutoRelease, setLeaseAutoRelease] = useState(false);

  const [inviteCode, setInviteCode] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [seedingTemplate, setSeedingTemplate] = useState<string | null>(null);
  const [demoEnabled, setDemoEnabled] = useState(true);
  const [demoExpanded, setDemoExpanded] = useState(false);
  const [showAdvancedCreate, setShowAdvancedCreate] = useState(false);
  const [showGlobalTokens, setShowGlobalTokens] = useState(false);
  const [showOAuthModal, setShowOAuthModal] = useState(false);
  const [showSystemStatus, setShowSystemStatus] = useState(false);
  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(null);
  const [rateLimitNotice, setRateLimitNotice] = useState<{
    remainingSeconds: number | null;
    bucket?: string;
  } | null>(null);

  const demoCards = [
    {
      id: "bookstore",
      badge: t("home.demoBookstoreBadge"),
      title: t("home.demoBookstoreTitle"),
      desc: t("home.demoBookstoreDesc"),
      tips: [t("home.demoBookstoreTip1"), t("home.demoBookstoreTip2"), t("home.demoBookstoreTip3")],
    },
    {
      id: "whitepaper",
      badge: t("home.demoWhitepaperBadge"),
      title: t("home.demoWhitepaperTitle"),
      desc: t("home.demoWhitepaperDesc"),
      tips: [t("home.demoWhitepaperTip1"), t("home.demoWhitepaperTip2"), t("home.demoWhitepaperTip3")],
    },
  ];

  async function handleSeedDemo(templateId: string) {
    setSeedingTemplate(templateId);
    setFeedback(null);
    try {
      const created = await apiFetch<Project>("/api/v1/demos/seed", {
        method: "POST",
        body: JSON.stringify({ template: templateId, lang: locale }),
      });
      router.push(`/projects/${created.id}`);
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("home.seedFailed") });
      setSeedingTemplate(null);
    }
  }

  async function loadProjects() {
    setLoading(true);
    try {
      const me = await apiFetch<User>("/api/v1/auth/me");
      setUser(me);
      const list = await apiFetch<Project[]>("/api/v1/projects");
      setProjects(list);
    } catch {
      clearAuthSession();
      router.replace("/login");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!getStoredToken()) {
      router.replace("/login");
      return;
    }
    setUser(getStoredUser<User>());
    loadProjects();
    apiFetch<{ enabled: boolean }>("/api/v1/demos/status", {}, false)
      .then((res) => setDemoEnabled(res.enabled))
      .catch(() => {});
    apiFetch<SystemStatusResponse>("/api/v1/system/status")
      .then((res) => setSystemStatus(res))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function handleRateLimited(event: Event) {
      const customEvent = event as CustomEvent<RateLimitedEventDetail>;
      const rawRetry = customEvent.detail?.retryAfterSeconds;
      const remainingSeconds =
        typeof rawRetry === "number" && Number.isFinite(rawRetry)
          ? Math.max(0, Math.ceil(rawRetry))
          : null;
      setRateLimitNotice({
        remainingSeconds,
        bucket: customEvent.detail?.bucket,
      });
    }
    window.addEventListener(RATE_LIMITED_EVENT, handleRateLimited);
    return () => window.removeEventListener(RATE_LIMITED_EVENT, handleRateLimited);
  }, []);

  const isRateLimitCountingDown =
    rateLimitNotice !== null &&
    rateLimitNotice.remainingSeconds !== null &&
    rateLimitNotice.remainingSeconds > 0;

  useEffect(() => {
    if (!isRateLimitCountingDown) return;
    const timer = window.setInterval(() => {
      setRateLimitNotice((prev) => {
        if (!prev || prev.remainingSeconds === null || prev.remainingSeconds <= 0) {
          return prev;
        }
        return { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRateLimitCountingDown]);

  const systemDotClass =
    systemStatus === null
      ? "bg-zinc-300"
      : !systemStatus.database.connected ||
          (systemStatus.pubsub.mode === "redis" && !systemStatus.pubsub.connected)
        ? "bg-rose-500"
        : systemStatus.security.warnings.length > 0
          ? "bg-amber-500"
          : "bg-emerald-500";

  function getRateLimitBucketLabel(bucket: string): string {
    switch (bucket) {
      case "auth":
        return t("rateLimit.bucket.auth");
      case "webhook":
        return t("rateLimit.bucket.webhook");
      case "api":
        return t("rateLimit.bucket.api");
      default:
        return bucket;
    }
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      const constraints = constraintsText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await apiFetch<Project>("/api/v1/projects", {
        method: "POST",
        body: JSON.stringify({
          name,
          description,
          goal,
          success_criteria: successCriteria,
          constraints,
          settings: {
            require_human_task_publish: requireHumanPublish,
            require_human_acceptance: requireHumanAccept,
            lease_timeout_minutes: 120,
            lease_auto_release: leaseAutoRelease,
          },
        }),
      });
      setShowCreate(false);
      router.push(`/projects/${created.id}`);
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("home.createFailed") });
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteCode.trim()) return;
    setFeedback(null);
    const cleaned = inviteCode.trim().split("/").pop() || inviteCode.trim();
    try {
      const res = await apiFetch<{ project_id: string; project_name: string }>(
        `/api/v1/invitations/${cleaned}/accept`,
        { method: "POST" }
      );
      setFeedback({ type: "ok", msg: t("home.joinedProject", { name: res.project_name }) });
      setInviteCode("");
      await loadProjects();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("home.invalidInvite") });
    }
  }

  return (
    <div className="min-h-screen bg-[#fafafa]">
      <header className="h-14 bg-white/95 backdrop-blur border-b border-zinc-200 sticky top-0 z-20">
        <div className="h-full max-w-6xl mx-auto px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-zinc-950 leading-tight truncate">
                {t("common.appName")}
              </div>
              <div className="text-[11px] text-zinc-500 truncate hidden sm:block">
                {t("home.headerSubtitle")}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <NotificationBell />
            <LanguageToggle />
            <button
              type="button"
              onClick={() => setShowGlobalTokens(true)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-800 bg-zinc-100 hover:bg-zinc-200/80 px-2.5 py-1.5 rounded-lg border border-zinc-200 transition"
            >
              <Globe className="w-3.5 h-3.5 text-zinc-700" />
              <span className="hidden md:inline">{t("home.globalAgentsBtn")}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowOAuthModal(true)}
              aria-label={t("oauth.lobbyBtnAria")}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 bg-white hover:bg-zinc-50 px-2.5 py-1.5 rounded-lg border border-zinc-200 transition"
            >
              <Link2 className="w-3.5 h-3.5 text-zinc-500" />
              <span className="hidden md:inline">{t("oauth.lobbyBtn")}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSystemStatus(true)}
              aria-label={t("system.lobbyBtnAria")}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 bg-white hover:bg-zinc-50 px-2.5 py-1.5 rounded-lg border border-zinc-200 transition"
            >
              <Activity className="w-3.5 h-3.5 text-zinc-500" />
              <span className="hidden md:inline">{t("system.lobbyBtn")}</span>
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full shrink-0 ${systemDotClass}`}
              />
            </button>
            {user && (
              <div className="text-right hidden lg:block pl-1 border-l border-zinc-200">
                <div className="text-xs font-medium text-zinc-900 leading-tight">{user.display_name}</div>
                <div className="text-[11px] text-zinc-500 leading-tight">{user.email}</div>
              </div>
            )}
            <button
              onClick={() => {
                clearAuthSession();
                router.push("/login");
              }}
              className="inline-flex items-center gap-1.5 text-xs text-zinc-600 hover:text-zinc-950 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t("home.logout")}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Top Action Bar */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-950">{t("home.title")}</h1>
            <p className="text-xs text-zinc-500 mt-1">{t("home.subtitle")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <form onSubmit={handleJoinByCode} className="flex items-center gap-2">
              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-2.5" />
                <input
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder={t("home.invitePlaceholder")}
                  className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-300 bg-white w-52 text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 transition"
              >
                {t("home.joinProject")}
              </button>
            </form>
            <button
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 transition shadow-2xs"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              {t("home.newProject")}
            </button>
          </div>
        </div>

        {rateLimitNotice && (
          <div
            role="alert"
            className="rounded-xl px-4 py-3 text-xs border bg-amber-50 border-amber-200 text-amber-900 flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{t("rateLimit.bannerTitle")}</span>
                  {rateLimitNotice.bucket && (
                    <span className="px-2 py-0.5 text-[11px] rounded-md bg-amber-100 text-amber-800 border border-amber-200 font-medium">
                      {t("rateLimit.bucketLabel", {
                        bucket: getRateLimitBucketLabel(rateLimitNotice.bucket),
                      })}
                    </span>
                  )}
                </div>
                <div className="text-xs text-amber-800 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="tabular-nums">
                    {rateLimitNotice.remainingSeconds === null
                      ? t("rateLimit.bannerGeneric")
                      : rateLimitNotice.remainingSeconds > 0
                        ? t("rateLimit.bannerCountdown", {
                            seconds: rateLimitNotice.remainingSeconds,
                          })
                        : t("rateLimit.bannerReady")}
                  </span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setRateLimitNotice(null)}
              aria-label={t("rateLimit.dismissAria")}
              className="p-1 rounded-lg text-amber-700 hover:text-amber-900 hover:bg-amber-100 transition shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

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

        {/* Project Grid (shown first) */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2].map((n) => (
              <div key={n} className="h-44 rounded-xl bg-white border border-zinc-200 animate-pulse" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="bg-white rounded-xl border border-dashed border-zinc-300 p-12 text-center">
            <Target className="w-8 h-8 text-zinc-400 mx-auto mb-3" />
            <h2 className="text-sm font-semibold text-zinc-900 mb-1">{t("home.emptyTitle")}</h2>
            <p className="text-xs text-zinc-500 mb-5 max-w-md mx-auto">{t("home.emptyDesc")}</p>
            <button
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 transition"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              {t("home.emptyAction")}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {projects.map((p) => (
              <Link
                key={p.id}
                href={`/projects/${p.id}`}
                className="group block bg-white rounded-xl border border-zinc-200 p-5 hover:border-zinc-400 hover:shadow-xs transition"
              >
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-zinc-950 group-hover:text-zinc-900 truncate">
                      {p.name}
                    </h2>
                    {p.description && (
                      <p className="text-xs text-zinc-500 mt-1 line-clamp-2 leading-relaxed">{p.description}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1 justify-end shrink-0">
                    {p.my_roles.map((r) => (
                      <span
                        key={r}
                        className="px-2 py-0.5 text-[11px] rounded-md bg-zinc-100 text-zinc-700 border border-zinc-200 font-medium"
                      >
                        {getRoleLabel(r, true)}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg bg-zinc-50 border border-zinc-200/70 p-3 mb-4">
                  <div className="text-[11px] font-medium text-zinc-500 flex items-center gap-1.5 mb-1">
                    <Target className="w-3.5 h-3.5 text-zinc-700" />
                    {t("home.projectGoal")}
                  </div>
                  <p className="text-xs text-zinc-800 line-clamp-2 leading-relaxed">{p.goal}</p>
                </div>

                <div className="flex items-center justify-between text-xs text-zinc-500">
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                    {t("home.constraintsCount", { count: p.constraints.length })}
                  </span>
                  <span className="inline-flex items-center gap-1 text-zinc-900 font-medium group-hover:translate-x-0.5 transition-transform">
                    <span>{t("home.enterWorkspace").replace(/\s*→$/, "")}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}

        {/* Ready-made Demo Templates (shown below projects; collapsed when user already has projects) */}
        {demoEnabled && (
          !loading && projects.length > 0 && !demoExpanded ? (
            <div className="rounded-xl bg-white border border-zinc-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-zinc-600">
                <span className="h-6 w-6 rounded-md bg-amber-50 border border-amber-200/80 flex items-center justify-center shrink-0">
                  <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                </span>
                <span>{t("home.demoCompactHint")}</span>
              </div>
              <button
                type="button"
                onClick={() => setDemoExpanded(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition"
              >
                <ChevronDown className="w-3.5 h-3.5" />
                {t("home.demoExpandBtn")}
              </button>
            </div>
          ) : (
            <section className="rounded-xl bg-white border border-zinc-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-100">
                <div className="flex items-center gap-2">
                  <span className="h-6 w-6 rounded-md bg-amber-50 border border-amber-200/80 flex items-center justify-center">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                  </span>
                  <h2 className="text-sm font-semibold text-zinc-950">{t("home.demoSectionTitle")}</h2>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-zinc-500 hidden sm:inline">{t("home.demoSectionSubtitle")}</span>
                  {projects.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDemoExpanded(false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                      {t("home.demoCollapseBtn")}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {demoCards.map((demo) => (
                  <div
                    key={demo.id}
                    className="bg-zinc-50/70 rounded-xl border border-zinc-200 p-4 flex flex-col justify-between gap-4 hover:border-zinc-300 transition"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-white text-zinc-700 border border-zinc-200">
                          {demo.badge}
                        </span>
                        <h3 className="font-semibold text-sm text-zinc-950">{demo.title}</h3>
                      </div>
                      <p className="text-xs text-zinc-600 leading-relaxed">{demo.desc}</p>
                      <ul className="space-y-1.5 pt-1 border-t border-zinc-200/70">
                        {demo.tips.map((tip, i) => (
                          <li key={i} className="text-xs text-zinc-700 flex items-start gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{tip}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <button
                      onClick={() => handleSeedDemo(demo.id)}
                      disabled={seedingTemplate !== null}
                      className="w-full py-2 rounded-lg bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition disabled:opacity-50"
                    >
                      {seedingTemplate === demo.id ? t("home.demoSeeding") : t("home.demoEnter")}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )
        )}
      </main>

      {showCreate && (
        <div
          className="fixed inset-0 bg-zinc-950/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCreate(false);
          }}
        >
          <div className="bg-white rounded-xl border border-zinc-200 shadow-2xl max-w-xl w-full p-6 my-8">
            <h2 className="text-base font-semibold text-zinc-950 mb-1">{t("home.createModalTitle")}</h2>
            <p className="text-xs text-zinc-500 mb-5">{t("home.createModalSubtitle")}</p>
            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("home.fieldName")}</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("home.fieldNamePlaceholder")}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  {t("overview.fieldDescription")}
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t("overview.fieldDescriptionPlaceholder")}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("home.fieldGoal")}</label>
                <textarea
                  required
                  rows={2}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder={t("home.fieldGoalPlaceholder")}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("home.fieldCriteria")}</label>
                <input
                  value={successCriteria}
                  onChange={(e) => setSuccessCriteria(e.target.value)}
                  placeholder={t("home.fieldCriteriaPlaceholder")}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">{t("home.fieldConstraints")}</label>
                <textarea
                  rows={3}
                  value={constraintsText}
                  onChange={(e) => setConstraintsText(e.target.value)}
                  placeholder={t("home.fieldConstraintsPlaceholder")}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvancedCreate((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-950 transition"
                >
                  {showAdvancedCreate ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {showAdvancedCreate
                      ? t("home.advancedToggleHide")
                      : t("home.advancedToggleShow")}
                  </span>
                </button>

                {showAdvancedCreate && (
                  <div className="mt-2.5 rounded-lg bg-zinc-50 border border-zinc-200 p-3.5 space-y-2.5 text-xs">
                    <div className="font-semibold text-zinc-800 uppercase tracking-wide text-[11px]">
                      {t("home.governanceTitle")}
                    </div>
                    <label className="flex items-center gap-2 text-zinc-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={requireHumanPublish}
                        onChange={(e) => setRequireHumanPublish(e.target.checked)}
                        className="rounded border-zinc-300 accent-zinc-900"
                      />
                      <span>{t("home.requireHumanPublish")}</span>
                    </label>
                    <label className="flex items-center gap-2 text-zinc-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={requireHumanAccept}
                        onChange={(e) => setRequireHumanAccept(e.target.checked)}
                        className="rounded border-zinc-300 accent-zinc-900"
                      />
                      <span>{t("home.requireHumanAccept")}</span>
                    </label>
                    <label className="flex items-center gap-2 text-zinc-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={leaseAutoRelease}
                        onChange={(e) => setLeaseAutoRelease(e.target.checked)}
                        className="rounded border-zinc-300 accent-zinc-900"
                      />
                      <span>{t("home.leaseAutoRelease")}</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs rounded-lg bg-zinc-900 text-white font-medium hover:bg-zinc-800"
                >
                  {t("home.createSubmit")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <GlobalAgentTokensModal
        open={showGlobalTokens}
        onClose={() => setShowGlobalTokens(false)}
        projects={projects}
      />

      <OAuthAccountsModal
        open={showOAuthModal}
        onClose={() => setShowOAuthModal(false)}
        onAccountsChanged={() => {
          apiFetch<User>("/api/v1/auth/me")
            .then((me) => setUser(me))
            .catch(() => {});
        }}
      />

      <SystemStatusModal
        open={showSystemStatus}
        onClose={() => setShowSystemStatus(false)}
        initialStatus={systemStatus}
        onStatusLoaded={setSystemStatus}
      />
    </div>
  );
}
