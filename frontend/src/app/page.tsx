"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Bot, CheckCircle2, FolderPlus, Globe, KeyRound, LogOut, ShieldAlert, Sparkles, Target, Users } from "lucide-react";

import GlobalAgentTokensModal from "@/components/GlobalAgentTokensModal";
import { apiFetch, clearAuthSession, getStoredToken, getStoredUser } from "@/lib/api";
import { ROLE_LABELS, type Project, type User } from "@/lib/types";

export default function HomePage() {
  const router = useRouter();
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
  const [showGlobalTokens, setShowGlobalTokens] = useState(false);

  const demoCards = [
    {
      id: "bookstore",
      badge: "软件研发协作",
      title: "线上书店 MVP（4人多 Agent 研发）",
      desc: "内置 4 位角色成员、2 份公共 API/视觉契约、多级父子任务树，开箱即可亲手体验防冲突硬拦截、PM 特批越界豁免、逐条清单验收和父任务自动汇总。",
      tips: [
        "点击《支付回调处理》草稿的「发布」-> 亲眼触发并行领地重叠硬拦截",
        "前往「验收工作台」-> 体验 PM 一键特批豁免越界 + 逐条核对通过验收",
        "前往「任务树」-> 认领就绪的前端任务并提交交付物",
      ],
    },
    {
      id: "whitepaper",
      badge: "通用文档协作",
      title: "2026 AI 行业年度白皮书（多 Agent 写书）",
      desc: "演示非纯代码项目如何用章节领地标签（如 doc:chapter-1）隔离多人 AI 写作范围、共享文风术语契约，并直接审阅 Markdown 交付正文。",
      tips: [
        "查看公共契约《白皮书统一样式与术语口径规范》",
        "前往「验收工作台」审阅研究员 Agent 提交的第一章调研正文",
        "体验「最终验收必须由人类确认」的门禁配置",
      ],
    },
  ];

  async function handleSeedDemo(templateId: string) {
    setSeedingTemplate(templateId);
    setFeedback(null);
    try {
      const created = await apiFetch<Project>("/api/v1/demos/seed", {
        method: "POST",
        body: JSON.stringify({ template: templateId }),
      });
      router.push(`/projects/${created.id}`);
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "生成 Demo 失败" });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "创建失败" });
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
      setFeedback({ type: "ok", msg: `已加入项目「${res.project_name}」` });
      setInviteCode("");
      await loadProjects();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : "邀请码无效" });
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-slate-900 leading-tight">Agent Coop Gateway</div>
              <div className="text-xs text-slate-500">开放式多人多 Agent 协作指挥部</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowGlobalTokens(true)}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg border border-indigo-200 transition"
            >
              <Globe className="w-4 h-4" />
              全局 Agent 接入
            </button>
            {user && (
              <div className="text-right">
                <div className="text-sm font-medium text-slate-800">{user.display_name}</div>
                <div className="text-xs text-slate-500">{user.email}</div>
              </div>
            )}
            <button
              onClick={() => {
                clearAuthSession();
                router.push("/login");
              }}
              className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
            >
              <LogOut className="w-4 h-4" />
              退出
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">我的协作项目</h1>
            <p className="text-sm text-slate-500 mt-1">
              创建一个项目定好总目标，拉上伙伴，各自接入自己最顺手的 AI Agent 协同交付。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <form onSubmit={handleJoinByCode} className="flex items-center gap-2">
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="粘贴邀请码或邀请链接"
                  className="pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 bg-white w-56 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <button
                type="submit"
                className="px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
              >
                加入项目
              </button>
            </form>
            <button
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm"
            >
              <FolderPlus className="w-4 h-4" />
              新建项目
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`mb-6 rounded-xl px-4 py-3 text-sm border ${
              feedback.type === "ok"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-rose-50 border-rose-200 text-rose-700"
            }`}
          >
            {feedback.msg}
          </div>
        )}

        {/* Ready-made Demo Templates */}
        {demoEnabled && (
        <section className="mb-8 rounded-2xl bg-gradient-to-br from-indigo-50 via-white to-amber-50/60 border border-indigo-100 p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-500" />
              <h2 className="text-base font-bold text-slate-900">现成 Demo 一键体验（开箱即玩）</h2>
            </div>
            <span className="text-xs text-slate-500">点击即可生成完整预置数据并直接进入项目工作台</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {demoCards.map((demo) => (
              <div
                key={demo.id}
                className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3 shadow-xs"
              >
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                      {demo.badge}
                    </span>
                    <h3 className="font-bold text-sm text-slate-900">{demo.title}</h3>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{demo.desc}</p>
                  <ul className="space-y-1 pt-1">
                    {demo.tips.map((tip, i) => (
                      <li key={i} className="text-xs text-slate-700 flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{tip}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  onClick={() => handleSeedDemo(demo.id)}
                  disabled={seedingTemplate !== null}
                  className="w-full py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-indigo-600 transition disabled:opacity-50"
                >
                  {seedingTemplate === demo.id ? "正在生成完整 Demo 数据..." : "一键生成并进入体验 →"}
                </button>
              </div>
            ))}
          </div>
        </section>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {[1, 2].map((n) => (
              <div key={n} className="h-44 rounded-2xl bg-white border border-slate-200 animate-pulse" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center">
            <Target className="w-10 h-10 text-indigo-500 mx-auto mb-3" />
            <h2 className="text-lg font-semibold text-slate-800 mb-1">还没有参与任何项目</h2>
            <p className="text-sm text-slate-500 mb-5">
              点击右上角「新建项目」定下你的第一个项目总目标，或输入朋友发给你的邀请码加入。
            </p>
            <button
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
            >
              <FolderPlus className="w-4 h-4" />
              立即创建第一个项目
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {projects.map((p) => (
              <Link
                key={p.id}
                href={`/projects/${p.id}`}
                className="group block bg-white rounded-2xl border border-slate-200 p-6 hover:border-indigo-400 hover:shadow-md transition"
              >
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 group-hover:text-indigo-700 transition">
                      {p.name}
                    </h2>
                    {p.description && <p className="text-xs text-slate-500 mt-0.5">{p.description}</p>}
                  </div>
                  <div className="flex flex-wrap gap-1 justify-end">
                    {p.my_roles.map((r) => (
                      <span
                        key={r}
                        className="px-2 py-0.5 text-xs rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 font-medium"
                      >
                        {ROLE_LABELS[r]?.split(" ")[0] || r}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-100 p-3 mb-4">
                  <div className="text-xs font-medium text-slate-500 flex items-center gap-1 mb-1">
                    <Target className="w-3.5 h-3.5 text-indigo-600" />
                    项目总目标
                  </div>
                  <p className="text-sm text-slate-800 line-clamp-2">{p.goal}</p>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                    {p.constraints.length} 条全局红线
                  </span>
                  <span className="inline-flex items-center gap-1 text-indigo-600 font-medium">
                    <Users className="w-3.5 h-3.5" />
                    进入工作台 →
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </main>

      {showCreate && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full p-6 my-8">
            <h2 className="text-lg font-bold text-slate-900 mb-1">创建协作项目</h2>
            <p className="text-xs text-slate-500 mb-5">
              明确总目标与全局红线，让之后接入的每一个 AI Agent 都知道边界和方向。
            </p>
            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">项目名称 *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：线上书店 MVP"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">一句话简介</label>
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="可选，方便新成员快速了解背景"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">项目总目标（North Star）*</label>
                <textarea
                  required
                  rows={2}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder="例如：上线支持浏览图书、购物车下单和后台管理的线上书店"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">总目标验收标准</label>
                <input
                  value={successCriteria}
                  onChange={(e) => setSuccessCriteria(e.target.value)}
                  placeholder="例如：核心前后端联调跑通、自动化测试通过、可一键部署"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  全局红线 / 共同约束（每行一条）
                </label>
                <textarea
                  rows={3}
                  value={constraintsText}
                  onChange={(e) => setConstraintsText(e.target.value)}
                  placeholder={"所有接口返回统一 JSON 格式\n严禁擅自修改他人任务领地内的文件"}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5 text-sm">
                <div className="font-medium text-slate-800 text-xs uppercase tracking-wide">
                  人类审批门禁与租约设置
                </div>
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requireHumanPublish}
                    onChange={(e) => setRequireHumanPublish(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>任务发布需由人类在网页终审（PM 的 Agent 仅起草申请）</span>
                </label>
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requireHumanAccept}
                    onChange={(e) => setRequireHumanAccept(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>最终验收通过需由人类确认（验收 Agent 仅提交预审意见）</span>
                </label>
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={leaseAutoRelease}
                    onChange={(e) => setLeaseAutoRelease(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>任务超时未心跳时自动释放锁（不勾选则告警并由 PM 手动解锁）</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-sm rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  创建项目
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
    </div>
  );
}
