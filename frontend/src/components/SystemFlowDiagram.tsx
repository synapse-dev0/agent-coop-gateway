"use client";

import { useState } from "react";
import { ArrowRight, Bot, CheckCircle2, Lock, ShieldCheck, Users } from "lucide-react";

import { useI18n } from "@/lib/i18n";

type FlowStageId = "agents" | "gateway" | "verify";

export default function SystemFlowDiagram() {
  const { t } = useI18n();
  const [activeStage, setActiveStage] = useState<FlowStageId>("gateway");

  const stages: {
    id: FlowStageId;
    step: string;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    badges: string[];
    detail: string;
    example: string;
  }[] = [
    {
      id: "agents",
      step: "01",
      title: t("login.flowStage1Title"),
      subtitle: t("login.flowStage1Sub"),
      icon: <Users className="w-4 h-4" />,
      badges: t("login.flowStage1Badges").split(" · "),
      detail: t("login.flowStage1Detail"),
      example: t("login.flowStage1Example"),
    },
    {
      id: "gateway",
      step: "02",
      title: t("login.flowStage2Title"),
      subtitle: t("login.flowStage2Sub"),
      icon: <Lock className="w-4 h-4" />,
      badges: t("login.flowStage2Badges").split(" · "),
      detail: t("login.flowStage2Detail"),
      example: t("login.flowStage2Example"),
    },
    {
      id: "verify",
      step: "03",
      title: t("login.flowStage3Title"),
      subtitle: t("login.flowStage3Sub"),
      icon: <ShieldCheck className="w-4 h-4" />,
      badges: t("login.flowStage3Badges").split(" · "),
      detail: t("login.flowStage3Detail"),
      example: t("login.flowStage3Example"),
    },
  ];

  const current = stages.find((s) => s.id === activeStage) ?? stages[1];

  return (
    <div className="rounded-xl border border-zinc-200 bg-white/95 shadow-xs p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 text-xs font-medium text-zinc-600">
          <Bot className="w-3.5 h-3.5 text-zinc-900" />
          <span>{t("login.flowDiagramLabel")}</span>
        </div>
        <span className="text-[11px] font-mono text-zinc-400">{t("login.flowClickHint")}</span>
      </div>

      {/* 3-stage interactive pipeline */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-stretch">
        {stages.map((stage, idx) => {
          const isActive = stage.id === activeStage;
          return (
            <div key={stage.id} className="relative flex items-stretch">
              <button
                type="button"
                onClick={() => setActiveStage(stage.id)}
                aria-pressed={isActive}
                className={`w-full text-left rounded-lg border p-3.5 transition flex flex-col justify-between gap-2.5 ${
                  isActive
                    ? "border-zinc-900 bg-zinc-900 text-white shadow-xs"
                    : "border-zinc-200 bg-zinc-50/70 text-zinc-900 hover:border-zinc-300 hover:bg-white"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-mono text-[11px] font-semibold tabular-nums ${
                      isActive ? "text-zinc-300" : "text-zinc-400"
                    }`}
                  >
                    {stage.step}
                  </span>
                  <span
                    className={`h-6 w-6 rounded-md flex items-center justify-center ${
                      isActive ? "bg-zinc-800 text-emerald-400" : "bg-white border border-zinc-200 text-zinc-700"
                    }`}
                  >
                    {stage.icon}
                  </span>
                </div>

                <div>
                  <div className="text-sm font-semibold leading-snug">{stage.title}</div>
                  <div
                    className={`text-xs mt-1 leading-relaxed ${
                      isActive ? "text-zinc-300" : "text-zinc-500"
                    }`}
                  >
                    {stage.subtitle}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1 pt-0.5">
                  {stage.badges.map((badge) => (
                    <span
                      key={badge}
                      className={`px-1.5 py-0.5 rounded text-[11px] ${
                        isActive
                          ? "bg-zinc-800 text-zinc-200 border border-zinc-700"
                          : "bg-white text-zinc-600 border border-zinc-200"
                      }`}
                    >
                      {badge}
                    </span>
                  ))}
                </div>
              </button>

              {idx < stages.length - 1 && (
                <div className="hidden sm:flex items-center justify-center -mr-2.5 ml-0.5 z-10 pointer-events-none">
                  <div className="h-5 w-5 rounded-full bg-white border border-zinc-200 flex items-center justify-center text-zinc-400 shadow-2xs">
                    <ArrowRight className="w-3 h-3" />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Selected stage detail strip */}
      <div className="rounded-lg border border-zinc-200 bg-zinc-50/90 p-3.5 space-y-2.5">
        <div className="flex items-start gap-2 text-xs text-zinc-700 leading-relaxed">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
          <span>{current.detail}</span>
        </div>
        <div className="flex items-start gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-600 leading-relaxed">
          <span className="shrink-0 px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[11px] font-medium">
            {t("login.flowExampleLabel")}
          </span>
          <span>{current.example}</span>
        </div>
      </div>
    </div>
  );
}
