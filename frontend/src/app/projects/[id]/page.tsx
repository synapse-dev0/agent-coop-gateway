"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Bot,
  FileCheck2,
  GitFork,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Settings,
  Users,
  X,
} from "lucide-react";

import ContractsConflictsTab from "@/components/ContractsConflictsTab";
import NotificationBell from "@/components/NotificationBell";
import OverviewTab from "@/components/OverviewTab";
import ProjectSettingsTab from "@/components/ProjectSettingsTab";
import ReviewsTab from "@/components/ReviewsTab";
import TasksTab from "@/components/TasksTab";
import TeamAgentsTab from "@/components/TeamAgentsTab";
import { apiFetch, getApiBase, getStoredToken } from "@/lib/api";
import { LanguageToggle, useI18n } from "@/lib/i18n";
import type {
  AgentToken,
  AuditLogItem,
  ConflictRecord,
  Contract,
  Invitation,
  Member,
  ProjectOverview,
  Submission,
  TaskItem,
  WebhookItem,
} from "@/lib/types";

type TabId = "overview" | "tasks" | "contracts" | "reviews" | "team" | "settings";

const VALID_TABS: ReadonlySet<TabId> = new Set<TabId>([
  "overview",
  "tasks",
  "contracts",
  "reviews",
  "team",
  "settings",
]);

export default function ProjectWorkspacePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const projectId = params.id;
  const { t, getRoleLabel } = useI18n();

  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [tabSubSelection, setTabSubSelection] = useState<{
    tab: TabId;
    sub: string;
    tick: number;
  } | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    try {
      setSidebarCollapsed(window.localStorage.getItem("acg_sidebar_collapsed") === "true");
    } catch {
      // Ignore storage errors
    }
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("acg_sidebar_collapsed", next ? "true" : "false");
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);
  const [sseConnected, setSseConnected] = useState(false);

  const [overview, setOverview] = useState<ProjectOverview | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [tokens, setTokens] = useState<AgentToken[]>([]);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [conflicts, setConflicts] = useState<ConflictRecord[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [commentRefreshTick, setCommentRefreshTick] = useState(0);

  const loadAll = useCallback(async () => {
    try {
      const ov = await apiFetch<ProjectOverview>(`/api/v1/projects/${projectId}/overview`);
      setOverview(ov);
      const canInvite = ov.project.my_permissions.includes("member:invite");

      const [tks, mems, toks, ctrs, cfs, subs, whs, logs, invs] = await Promise.all([
        apiFetch<TaskItem[]>(`/api/v1/projects/${projectId}/tasks`),
        apiFetch<Member[]>(`/api/v1/projects/${projectId}/members`),
        apiFetch<AgentToken[]>(`/api/v1/projects/${projectId}/agent-tokens?scope=all`),
        apiFetch<Contract[]>(`/api/v1/projects/${projectId}/contracts`),
        apiFetch<ConflictRecord[]>(`/api/v1/projects/${projectId}/conflicts`),
        apiFetch<Submission[]>(`/api/v1/projects/${projectId}/submissions`),
        apiFetch<WebhookItem[]>(`/api/v1/projects/${projectId}/webhooks`),
        apiFetch<AuditLogItem[]>(`/api/v1/projects/${projectId}/audit-logs`),
        canInvite ? apiFetch<Invitation[]>(`/api/v1/projects/${projectId}/invitations`) : Promise.resolve([]),
      ]);

      setTasks(tks);
      setMembers(mems);
      setTokens(toks);
      setContracts(ctrs);
      setConflicts(cfs);
      setSubmissions(subs);
      setWebhooks(whs);
      setAuditLogs(logs);
      setInvitations(invs);
      setCommentRefreshTick((prev) => prev + 1);
    } catch {
      router.replace("/");
    } finally {
      setLoading(false);
    }
  }, [projectId, router]);

  const handleSelectTab = useCallback((tab: string, subTab?: string) => {
    if (VALID_TABS.has(tab as TabId)) {
      const targetTab = tab as TabId;
      setActiveTab(targetTab);
      if (subTab) {
        setTabSubSelection((prev) => ({
          tab: targetTab,
          sub: subTab,
          tick: (prev?.tick ?? 0) + 1,
        }));
      }
      setMobileNavOpen(false);
    }
  }, []);

  useEffect(() => {
    const tabParam = new URLSearchParams(window.location.search).get("tab");
    if (tabParam && VALID_TABS.has(tabParam as TabId)) {
      setActiveTab(tabParam as TabId);
    }
  }, [projectId]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      router.replace(`/login?next=${encodeURIComponent(`/projects/${projectId}`)}`);
      return;
    }
    loadAll();

    // Live SSE subscription for instant updates when any external Agent acts
    const es = new EventSource(
      `${getApiBase()}/api/v1/projects/${projectId}/events?token=${encodeURIComponent(token)}`
    );
    es.addEventListener("connected", () => setSseConnected(true));
    const refreshEvents = [
      "task.created",
      "task.published",
      "task.ready",
      "task.claimed",
      "task.approved",
      "task.rejected",
      "task.completed",
      "task.comment_created",
      "submission.created",
      "conflict.detected",
      "conflict.waived",
      "contract.created",
      "contract.updated",
      "member.joined",
    ];
    for (const ev of refreshEvents) {
      es.addEventListener(ev, () => {
        loadAll();
      });
    }
    es.onerror = () => setSseConnected(false);

    return () => {
      es.close();
    };
  }, [projectId, router, loadAll]);

  if (loading || !overview) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#fafafa] text-xs text-zinc-500">
        {t("workspace.loading")}
      </div>
    );
  }

  const { project, stats } = overview;
  const pendingReviewCount =
    stats.in_review_tasks + submissions.filter((s) => s.status === "scope_blocked").length;

  const tabs: {
    id: TabId;
    group: "main" | "manage";
    label: string;
    subtitle: string;
    icon: React.ReactNode;
    badge?: number;
    badgeTone?: "neutral" | "rose" | "amber";
  }[] = [
    {
      id: "overview",
      group: "main",
      label: t("workspace.tabOverview"),
      subtitle: t("workspace.subtitleOverview"),
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
    {
      id: "tasks",
      group: "main",
      label: t("workspace.tabTasks"),
      subtitle: t("workspace.subtitleTasks"),
      icon: <GitFork className="w-4 h-4" />,
      badge: stats.total_tasks,
      badgeTone: "neutral",
    },
    {
      id: "contracts",
      group: "main",
      label: t("workspace.tabContracts"),
      subtitle: t("workspace.subtitleContracts"),
      icon: <BookOpen className="w-4 h-4" />,
      badge: stats.open_conflicts || undefined,
      badgeTone: "rose",
    },
    {
      id: "reviews",
      group: "main",
      label: t("workspace.tabReviews"),
      subtitle: t("workspace.subtitleReviews"),
      icon: <FileCheck2 className="w-4 h-4" />,
      badge: pendingReviewCount || undefined,
      badgeTone: "amber",
    },
    {
      id: "team",
      group: "main",
      label: t("workspace.tabTeam"),
      subtitle: t("workspace.subtitleTeam"),
      icon: <Users className="w-4 h-4" />,
    },
    {
      id: "settings",
      group: "manage",
      label: t("workspace.tabSettings"),
      subtitle: t("workspace.subtitleSettings"),
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  const activeTabMeta = tabs.find((item) => item.id === activeTab) ?? tabs[0];
  const mainTabs = tabs.filter((item) => item.group === "main");
  const manageTabs = tabs.filter((item) => item.group === "manage");

  function renderNavItem(tab: (typeof tabs)[number]) {
    const active = activeTab === tab.id;
    const badgeClass =
      tab.badgeTone === "rose"
        ? "bg-rose-50 text-rose-700 border-rose-200"
        : tab.badgeTone === "amber"
          ? "bg-amber-50 text-amber-800 border-amber-200"
          : active
            ? "bg-zinc-800 text-zinc-200 border-zinc-700"
            : "bg-zinc-100 text-zinc-600 border-zinc-200";

    return (
      <button
        key={tab.id}
        type="button"
        onClick={() => handleSelectTab(tab.id)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition ${
          active
            ? "bg-zinc-900 text-white shadow-2xs"
            : "text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100"
        }`}
      >
        <span className="inline-flex items-center gap-2.5 min-w-0">
          <span className={active ? "text-zinc-200" : "text-zinc-400"}>{tab.icon}</span>
          <span className="truncate">{tab.label}</span>
        </span>
        {tab.badge !== undefined && tab.badge > 0 && (
          <span
            className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded border shrink-0 ${badgeClass}`}
          >
            {tab.badge}
          </span>
        )}
      </button>
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white">
      {/* Top Project Identity */}
      <div className="p-4 border-b border-zinc-200 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-950 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t("workspace.backLobby")}</span>
          </Link>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={t("workspace.collapseNavAria")}
              aria-label={t("workspace.collapseNavAria")}
              className="hidden lg:inline-flex p-1 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label={t("workspace.closeNavAria")}
              className="lg:hidden p-1 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex items-start gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0 mt-0.5">
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-sm font-semibold text-zinc-950 leading-snug break-words">
              {project.name}
            </h1>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {project.my_roles.map((r) => (
                <span
                  key={r}
                  className="px-1.5 py-0.5 text-[10px] rounded bg-zinc-100 border border-zinc-200 text-zinc-700 font-medium"
                >
                  {getRoleLabel(r, true)}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Progress & Live Sync Status */}
      <div className="px-4 py-3.5 border-b border-zinc-200 space-y-2.5 bg-zinc-50/60">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-500">{t("workspace.goalProgress")}</span>
            <span className="font-mono font-semibold text-zinc-900 tabular-nums">
              {stats.completion_percent}%
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-zinc-200 overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all"
              style={{ width: `${stats.completion_percent}%` }}
            />
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px]">
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-medium ${
              sseConnected
                ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                : "bg-zinc-100 text-zinc-500 border-zinc-200"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                sseConnected ? "bg-emerald-500 animate-pulse" : "bg-zinc-400"
              }`}
            />
            <Radio className="w-3 h-3" />
            {sseConnected ? t("workspace.sseLive") : t("workspace.sseOffline")}
          </span>
          <span className="font-mono text-zinc-500 tabular-nums">
            {stats.done_tasks}/{stats.leaf_tasks}
          </span>
        </div>
      </div>

      {/* Primary Module Navigation */}
      <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
        <div className="space-y-1">
          <div className="px-3 pb-1 text-[11px] font-semibold text-zinc-400">
            {t("workspace.navGroupMain")}
          </div>
          {mainTabs.map(renderNavItem)}
        </div>

        <div className="pt-3 border-t border-zinc-200/80 space-y-1">
          <div className="px-3 pb-1 text-[11px] font-semibold text-zinc-400">
            {t("workspace.navGroupManage")}
          </div>
          {manageTabs.map(renderNavItem)}
        </div>
      </nav>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#fafafa] flex">
      {/* Desktop Sticky Sidebar */}
      {!sidebarCollapsed && (
        <aside className="hidden lg:block w-64 shrink-0 border-r border-zinc-200 bg-white sticky top-0 h-screen">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile Slide-over Navigation */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-zinc-950/40 backdrop-blur-xs flex"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setMobileNavOpen(false);
            }
          }}
        >
          <aside className="w-72 max-w-[85vw] h-full border-r border-zinc-200 bg-white shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 bg-white/95 backdrop-blur border-b border-zinc-200 sticky top-0 z-30">
          <div
            className={`h-full mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 ${
              sidebarCollapsed ? "max-w-7xl" : "max-w-6xl"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                title={sidebarCollapsed ? t("workspace.expandNavAria") : t("workspace.collapseNavAria")}
                aria-label={sidebarCollapsed ? t("workspace.expandNavAria") : t("workspace.collapseNavAria")}
                className="hidden lg:inline-flex p-1.5 rounded-lg border border-zinc-200 text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 transition"
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label={t("workspace.openNavAria")}
                className="lg:hidden p-1.5 rounded-lg border border-zinc-200 text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-950 truncate">{activeTabMeta.label}</h2>
                  <span className="hidden sm:inline text-xs text-zinc-300">/</span>
                  <span className="hidden md:inline text-xs text-zinc-500 truncate">{activeTabMeta.subtitle}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <NotificationBell
                currentProjectId={projectId}
                onSelectTab={handleSelectTab}
                onRefreshProject={loadAll}
              />
              <LanguageToggle />
            </div>
          </div>
        </header>

        <main
          className={`flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-16 ${
            sidebarCollapsed ? "max-w-7xl" : "max-w-6xl"
          }`}
        >
          {activeTab === "overview" && (
            <OverviewTab
              overview={overview}
              auditLogs={auditLogs}
              tasks={tasks}
              conflicts={conflicts}
              submissions={submissions}
              tokens={tokens}
              members={members}
              onSelectTab={handleSelectTab}
              onRefresh={loadAll}
            />
          )}
          {activeTab === "tasks" && (
            <TasksTab
              project={project}
              tasks={tasks}
              members={members}
              onRefresh={loadAll}
              refreshTick={commentRefreshTick}
            />
          )}
          {activeTab === "contracts" && (
            <ContractsConflictsTab
              project={project}
              contracts={contracts}
              conflicts={conflicts}
              tasks={tasks}
              initialSection={
                tabSubSelection?.tab === "contracts" &&
                (tabSubSelection.sub === "guides" || tabSubSelection.sub === "conflicts")
                  ? tabSubSelection.sub
                  : undefined
              }
              sectionTick={tabSubSelection?.tab === "contracts" ? tabSubSelection.tick : 0}
              onRefresh={loadAll}
            />
          )}
          {activeTab === "reviews" && (
            <ReviewsTab
              project={project}
              tasks={tasks}
              submissions={submissions}
              initialQueue={
                tabSubSelection?.tab === "reviews" &&
                (tabSubSelection.sub === "pending" || tabSubSelection.sub === "blocked")
                  ? tabSubSelection.sub
                  : undefined
              }
              queueTick={tabSubSelection?.tab === "reviews" ? tabSubSelection.tick : 0}
              onRefresh={loadAll}
            />
          )}
          {activeTab === "team" && (
            <TeamAgentsTab
              project={project}
              members={members}
              invitations={invitations}
              tokens={tokens}
              onRefresh={loadAll}
            />
          )}
          {activeTab === "settings" && (
            <ProjectSettingsTab project={project} webhooks={webhooks} onRefresh={loadAll} />
          )}
        </main>
      </div>
    </div>
  );
}
