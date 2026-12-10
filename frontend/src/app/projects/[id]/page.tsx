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
  Radio,
  Users,
} from "lucide-react";

import ContractsConflictsTab from "@/components/ContractsConflictsTab";
import NotificationBell from "@/components/NotificationBell";
import OverviewTab from "@/components/OverviewTab";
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

type TabId = "overview" | "tasks" | "contracts" | "reviews" | "team";

const VALID_TABS: ReadonlySet<TabId> = new Set<TabId>([
  "overview",
  "tasks",
  "contracts",
  "reviews",
  "team",
]);

export default function ProjectWorkspacePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const projectId = params.id;
  const { t, getRoleLabel } = useI18n();

  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [loading, setLoading] = useState(true);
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

  const handleSelectTab = useCallback((tab: string) => {
    if (VALID_TABS.has(tab as TabId)) {
      setActiveTab(tab as TabId);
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
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        {t("workspace.loading")}
      </div>
    );
  }

  const { project, stats } = overview;
  const pendingReviewCount =
    stats.in_review_tasks + submissions.filter((s) => s.status === "scope_blocked").length;

  const tabs: { id: TabId; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: "overview", label: t("workspace.tabOverview"), icon: <LayoutDashboard className="w-4 h-4" /> },
    {
      id: "tasks",
      label: t("workspace.tabTasks"),
      icon: <GitFork className="w-4 h-4" />,
      badge: stats.total_tasks,
    },
    {
      id: "contracts",
      label: t("workspace.tabContracts"),
      icon: <BookOpen className="w-4 h-4" />,
      badge: stats.open_conflicts || undefined,
    },
    {
      id: "reviews",
      label: t("workspace.tabReviews"),
      icon: <FileCheck2 className="w-4 h-4" />,
      badge: pendingReviewCount || undefined,
    },
    { id: "team", label: t("workspace.tabTeam"), icon: <Users className="w-4 h-4" /> },
  ];

  const myRolesLabel = project.my_roles.map((r) => getRoleLabel(r, true)).join(" / ");

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      {/* Top Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <Link
                href="/"
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                title={t("workspace.backLobby")}
              >
                <ArrowLeft className="w-4 h-4" />
              </Link>
              <div className="h-8 w-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h1 className="font-bold text-slate-900 truncate">{project.name}</h1>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span>{t("workspace.myRoles", { roles: myRolesLabel })}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="hidden sm:flex items-center gap-2 text-xs">
                <span className="text-slate-500">{t("workspace.goalProgress")}</span>
                <div className="w-28 h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all"
                    style={{ width: `${stats.completion_percent}%` }}
                  />
                </div>
                <span className="font-semibold text-slate-800">{stats.completion_percent}%</span>
              </div>
              <span
                className={`inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full border ${
                  sseConnected
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-100 text-slate-500 border-slate-200"
                }`}
              >
                <Radio className="w-3 h-3" />
                {sseConnected ? t("workspace.sseLive") : t("workspace.sseOffline")}
              </span>
              <NotificationBell
                currentProjectId={projectId}
                onSelectTab={handleSelectTab}
                onRefreshProject={loadAll}
              />
              <LanguageToggle />
            </div>
          </div>

          {/* 5-tab navigation */}
          <nav className="flex items-center gap-1 overflow-x-auto -mb-px">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition ${
                    active
                      ? "border-indigo-600 text-indigo-700"
                      : "border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300"
                  }`}
                >
                  {tab.icon}
                  {tab.label}
                  {tab.badge !== undefined && tab.badge > 0 && (
                    <span
                      className={`ml-1 px-1.5 py-0.5 text-xs rounded-full ${
                        active ? "bg-indigo-100 text-indigo-700" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6">
        {activeTab === "overview" && (
          <OverviewTab overview={overview} auditLogs={auditLogs} onRefresh={loadAll} />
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
            onRefresh={loadAll}
          />
        )}
        {activeTab === "reviews" && (
          <ReviewsTab project={project} tasks={tasks} submissions={submissions} onRefresh={loadAll} />
        )}
        {activeTab === "team" && (
          <TeamAgentsTab
            project={project}
            members={members}
            invitations={invitations}
            tokens={tokens}
            webhooks={webhooks}
            onRefresh={loadAll}
          />
        )}
      </main>
    </div>
  );
}
