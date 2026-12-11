"use client";

import { useEffect, useState } from "react";
import { Bell, Save, ShieldCheck, SlidersHorizontal, Trash2, Webhook } from "lucide-react";

import CliQuickstartCard from "@/components/CliQuickstartCard";
import GitHubIntegrationCard from "@/components/GitHubIntegrationCard";
import SemanticAuditorCard from "@/components/SemanticAuditorCard";
import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { Project, WebhookItem } from "@/lib/types";

interface Props {
  project: Project;
  webhooks: WebhookItem[];
  onRefresh: () => Promise<void>;
}

export default function ProjectSettingsTab({ project, webhooks, onRefresh }: Props) {
  const { t } = useI18n();
  const canManage = project.my_permissions.includes("project:manage");
  const canManageWebhooks = project.my_permissions.includes("webhook:manage");

  const [section, setSection] = useState<"rules" | "integrations">("rules");

  // Governance & lease rules state
  const [requireHumanPublish, setRequireHumanPublish] = useState(
    Boolean(project.settings?.require_human_task_publish)
  );
  const [requireHumanAccept, setRequireHumanAccept] = useState(
    Boolean(project.settings?.require_human_acceptance)
  );
  const [leaseAutoRelease, setLeaseAutoRelease] = useState(Boolean(project.settings?.lease_auto_release));
  const [leaseMinutes, setLeaseMinutes] = useState(Number(project.settings?.lease_timeout_minutes || 120));
  const [savingRules, setSavingRules] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // Webhook form state
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("");
  const [savingWebhook, setSavingWebhook] = useState(false);

  useEffect(() => {
    setRequireHumanPublish(Boolean(project.settings?.require_human_task_publish));
    setRequireHumanAccept(Boolean(project.settings?.require_human_acceptance));
    setLeaseAutoRelease(Boolean(project.settings?.lease_auto_release));
    setLeaseMinutes(Number(project.settings?.lease_timeout_minutes || 120));
  }, [project]);

  async function handleSaveGovernance(e: React.FormEvent) {
    e.preventDefault();
    setSavingRules(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          settings: {
            require_human_task_publish: requireHumanPublish,
            require_human_acceptance: requireHumanAccept,
            lease_timeout_minutes: leaseMinutes,
            lease_auto_release: leaseAutoRelease,
          },
        }),
      });
      setFeedback({ type: "ok", msg: t("settings.savedMsg") });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("overview.saveFailed") });
    } finally {
      setSavingRules(false);
    }
  }

  async function handleCreateWebhook(e: React.FormEvent) {
    e.preventDefault();
    setSavingWebhook(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/webhooks`, {
        method: "POST",
        body: JSON.stringify({ name: whName, target_url: whUrl, events: ["*"] }),
      });
      setWhName("");
      setWhUrl("");
      setFeedback({ type: "ok", msg: t("team.webhookAdded") });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("team.webhookAddFailed") });
    } finally {
      setSavingWebhook(false);
    }
  }

  async function handleDeleteWebhook(id: string) {
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/projects/${project.id}/webhooks/${id}`, { method: "DELETE" });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: "err", msg: err instanceof Error ? err.message : t("team.webhookAddFailed") });
    }
  }

  return (
    <div className="space-y-6">
      {/* Sub-navigation switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-xl border border-zinc-200 bg-zinc-100/80 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setSection("rules");
              setFeedback(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition ${
              section === "rules"
                ? "bg-white text-zinc-950 shadow-xs"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{t("settings.tabRules")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSection("integrations");
              setFeedback(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition ${
              section === "integrations"
                ? "bg-white text-zinc-950 shadow-xs"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <Webhook className="w-3.5 h-3.5" />
            <span>{t("settings.tabIntegrations")}</span>
          </button>
        </div>
      </div>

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

      {section === "rules" ? (
        <div className="space-y-6">
          {/* Governance & Timeout Controls */}
          <div className="bg-white rounded-xl border border-zinc-200 p-6 space-y-5">
            <div>
              <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-zinc-700" />
                {t("settings.governanceTitle")}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">{t("settings.governanceDesc")}</p>
            </div>

            {canManage ? (
              <form onSubmit={handleSaveGovernance} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl bg-zinc-50/80 border border-zinc-200 p-4 text-xs text-zinc-700">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={requireHumanPublish}
                      onChange={(e) => setRequireHumanPublish(e.target.checked)}
                      className="mt-0.5 accent-zinc-900"
                    />
                    <span className="leading-relaxed">{t("overview.editPublishGate")}</span>
                  </label>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={requireHumanAccept}
                      onChange={(e) => setRequireHumanAccept(e.target.checked)}
                      className="mt-0.5 accent-zinc-900"
                    />
                    <span className="leading-relaxed">{t("overview.editAcceptGate")}</span>
                  </label>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={leaseAutoRelease}
                      onChange={(e) => setLeaseAutoRelease(e.target.checked)}
                      className="mt-0.5 accent-zinc-900"
                    />
                    <span className="leading-relaxed">{t("overview.editAutoRelease")}</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-zinc-600">{t("overview.editLeaseMinutes")}</span>
                    <input
                      type="number"
                      min={5}
                      max={10080}
                      value={leaseMinutes}
                      onChange={(e) => setLeaseMinutes(Number(e.target.value))}
                      className="w-24 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-mono text-zinc-900"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingRules}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50 transition"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingRules ? t("common.saving") : t("overview.saveConfig")}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <div className="rounded-lg bg-zinc-50 border border-zinc-200 px-3.5 py-2.5 text-xs text-zinc-600">
                  {t("settings.readonlyHint")}
                </div>
                <div className="rounded-xl bg-zinc-50/70 border border-zinc-200 p-4 text-xs space-y-2.5">
                  <div className="flex justify-between gap-3 py-1 border-b border-zinc-200/70">
                    <span className="text-zinc-500">{t("overview.publishGateLabel")}</span>
                    <span className="font-medium text-zinc-900 text-right">
                      {project.settings?.require_human_task_publish
                        ? t("overview.publishGateHuman")
                        : t("overview.publishGateAgent")}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3 py-1 border-b border-zinc-200/70">
                    <span className="text-zinc-500">{t("overview.acceptGateLabel")}</span>
                    <span className="font-medium text-zinc-900 text-right">
                      {project.settings?.require_human_acceptance
                        ? t("overview.acceptGateHuman")
                        : t("overview.acceptGateAgent")}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3 pt-0.5">
                    <span className="text-zinc-500">{t("overview.leasePolicyLabel")}</span>
                    <span className="font-medium text-zinc-900 text-right tabular-nums">
                      {t("overview.leasePolicyMinutes", {
                        minutes: project.settings?.lease_timeout_minutes || 120,
                      })}{" "}
                      ·{" "}
                      {project.settings?.lease_auto_release
                        ? t("overview.leasePolicyAuto")
                        : t("overview.leasePolicyManual")}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Optional AI Pre-Check Configuration */}
          <SemanticAuditorCard project={project} />
        </div>
      ) : (
        <div className="space-y-6">
          <GitHubIntegrationCard project={project} />
          <CliQuickstartCard project={project} />

          {/* External Webhooks */}
          <div className="bg-white rounded-xl border border-zinc-200 p-6 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
                <Bell className="w-4 h-4 text-zinc-700" />
                {t("team.webhookTitle")}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">{t("settings.webhooksDesc")}</p>
            </div>

            {canManageWebhooks && (
              <form onSubmit={handleCreateWebhook} className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <input
                    required
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder={t("team.webhookNamePlaceholder")}
                    className="w-44 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs text-zinc-950 focus:border-zinc-900 focus:outline-none"
                  />
                  <input
                    required
                    value={whUrl}
                    onChange={(e) => setWhUrl(e.target.value)}
                    placeholder="https://example.com/webhook"
                    className="flex-1 min-w-[200px] rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-mono text-zinc-950 focus:border-zinc-900 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingWebhook}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50 transition"
                  >
                    {t("team.webhookAddBtn")}
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-2">
              {webhooks.length === 0 ? (
                <p className="text-xs text-zinc-500">{t("team.noWebhooks")}</p>
              ) : (
                webhooks.map((w) => (
                  <div
                    key={w.id}
                    className="rounded-lg bg-zinc-50 border border-zinc-200 px-3 py-2 flex items-center justify-between text-xs"
                  >
                    <div className="truncate">
                      <span className="font-semibold text-zinc-900">{w.name}</span>
                      <span className="ml-2 font-mono text-zinc-500">{w.target_url}</span>
                    </div>
                    {canManageWebhooks && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteWebhook(w.id)}
                        className="text-rose-600 hover:text-rose-700 ml-2 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
