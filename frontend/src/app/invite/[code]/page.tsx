"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CheckCircle2, Users } from "lucide-react";

import { apiFetch, getStoredToken } from "@/lib/api";

export default function InviteAcceptPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = params.code;

  const [statusMsg, setStatusMsg] = useState("正在验证邀请链接...");
  const [error, setError] = useState("");
  const [joinedProject, setJoinedProject] = useState<{ id: string; name: string; roles: string[] } | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      router.replace(`/login?next=${encodeURIComponent(`/invite/${code}`)}`);
      return;
    }

    apiFetch<{ project_id: string; project_name: string; roles: string[]; already_member: boolean }>(
      `/api/v1/invitations/${code}/accept`,
      { method: "POST" }
    )
      .then((res) => {
        setJoinedProject({ id: res.project_id, name: res.project_name, roles: res.roles });
        setStatusMsg(res.already_member ? "你已经是该项目成员" : "成功加入项目！");
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "加入失败");
      });
  }, [code, router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-lg border border-slate-200 p-8 text-center">
        <div className="mx-auto mb-4 h-12 w-12 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center">
          {joinedProject ? <CheckCircle2 className="w-7 h-7 text-emerald-600" /> : <Users className="w-6 h-6" />}
        </div>
        <h1 className="text-xl font-bold text-slate-900 mb-2">项目协作邀请</h1>
        {error ? (
          <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700 mb-4">{error}</div>
        ) : (
          <p className="text-sm text-slate-600 mb-4">{statusMsg}</p>
        )}

        {joinedProject && (
          <div className="bg-slate-50 rounded-xl p-4 mb-5 text-left border border-slate-200">
            <div className="text-xs text-slate-500">项目名称</div>
            <div className="font-semibold text-slate-900 mb-2">{joinedProject.name}</div>
            <div className="text-xs text-slate-500">分配角色</div>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {joinedProject.roles.map((r) => (
                <span key={r} className="px-2 py-0.5 text-xs rounded-full bg-indigo-100 text-indigo-700 font-medium">
                  {r}
                </span>
              ))}
            </div>
          </div>
        )}

        <button
          onClick={() => router.push(joinedProject ? `/projects/${joinedProject.id}` : "/")}
          className="w-full py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
        >
          {joinedProject ? "立即进入项目工作台" : "返回项目大厅"}
        </button>
      </div>
    </div>
  );
}
