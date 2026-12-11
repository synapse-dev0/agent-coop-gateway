"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CheckCircle2, Users } from "lucide-react";

import { apiFetch, getStoredToken } from "@/lib/api";
import { LanguageToggle, useI18n } from "@/lib/i18n";

type InviteStatus = "verifying" | "already_member" | "joined" | "error";

export default function InviteAcceptPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = params.code;
  const { t, getRoleLabel } = useI18n();

  const [inviteStatus, setInviteStatus] = useState<InviteStatus>("verifying");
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
        setInviteStatus(res.already_member ? "already_member" : "joined");
      })
      .catch((err) => {
        setInviteStatus("error");
        setError(err instanceof Error ? err.message : "");
      });
  }, [code, router]);

  const statusText =
    inviteStatus === "already_member"
      ? t("invite.alreadyMember")
      : inviteStatus === "joined"
        ? t("invite.joined")
        : t("invite.verifying");

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#fafafa] bg-engineering-grid p-4">
      <div className="max-w-md w-full bg-white rounded-xl shadow-sm border border-zinc-200 p-7 text-center">
        <div className="flex justify-end mb-3">
          <LanguageToggle />
        </div>
        <div className="mx-auto mb-4 h-11 w-11 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-900 flex items-center justify-center">
          {joinedProject ? <CheckCircle2 className="w-6 h-6 text-emerald-600" /> : <Users className="w-5 h-5" />}
        </div>
        <h1 className="text-lg font-semibold text-zinc-950 mb-1.5">{t("invite.title")}</h1>
        {inviteStatus === "error" ? (
          <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 mb-4">
            {error || t("invite.joinFailed")}
          </div>
        ) : (
          <p className="text-xs text-zinc-600 mb-5">{statusText}</p>
        )}

        {joinedProject && (
          <div className="bg-zinc-50 rounded-lg p-4 mb-5 text-left border border-zinc-200 space-y-2">
            <div>
              <div className="text-[11px] font-medium text-zinc-500">{t("invite.projectName")}</div>
              <div className="text-sm font-semibold text-zinc-950 mt-0.5">{joinedProject.name}</div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-zinc-500">{t("invite.assignedRoles")}</div>
              <div className="flex flex-wrap gap-1.5 mt-1">
                {joinedProject.roles.map((r) => (
                  <span
                    key={r}
                    className="px-2 py-0.5 text-xs rounded-md bg-white border border-zinc-200 text-zinc-800 font-medium"
                  >
                    {getRoleLabel(r, true)}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        <button
          onClick={() => router.push(joinedProject ? `/projects/${joinedProject.id}` : "/")}
          className="w-full py-2.5 rounded-lg bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition"
        >
          {joinedProject ? t("invite.enterWorkspace") : t("invite.backLobby")}
        </button>
      </div>
    </div>
  );
}
