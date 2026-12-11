"use client";

import { useEffect, useState } from "react";
import { AlertOctagon, BookOpen, Check, Copy, FilePlus2, History, ShieldCheck } from "lucide-react";

import { SimpleMarkdownView } from "@/components/SimpleMarkdown";
import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ConflictRecord, Contract, Project, TaskItem } from "@/lib/types";

interface Props {
  project: Project;
  contracts: Contract[];
  conflicts: ConflictRecord[];
  tasks?: TaskItem[];
  initialSection?: "guides" | "conflicts";
  sectionTick?: number;
  onRefresh: () => Promise<void>;
}

function looksLikeCodeOrJson(content: string): boolean {
  const trimmed = content.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith("{") ||
    trimmed.startsWith("[") ||
    trimmed.startsWith("openapi:") ||
    trimmed.startsWith("type ") ||
    trimmed.startsWith("interface ")
  );
}

export default function ContractsConflictsTab({
  project,
  contracts,
  conflicts,
  tasks = [],
  initialSection,
  sectionTick = 0,
  onRefresh,
}: Props) {
  const { t, formatDateTime, formatConflictMessage } = useI18n();
  const taskMap = new Map(tasks.map((tItem) => [tItem.id, tItem]));
  const canWriteContract = project.my_permissions.includes("contract:write");
  const [section, setSection] = useState<"guides" | "conflicts">(initialSection ?? "guides");
  const [showNew, setShowNew] = useState(false);

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection);
    }
  }, [initialSection, sectionTick]);

  const openConflictsCount = conflicts.filter(
    (cf) => cf.resolution_status === "open" || cf.resolution_status === "blocked"
  ).length;
  const [editing, setEditing] = useState<Contract | null>(null);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [changeNote, setChangeNote] = useState("");
  const [error, setError] = useState("");
  const [rawViewMap, setRawViewMap] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  function isRawView(c: Contract): boolean {
    if (c.id in rawViewMap) {
      return rawViewMap[c.id];
    }
    return looksLikeCodeOrJson(c.content || "");
  }

  function toggleViewMode(c: Contract, raw: boolean) {
    setRawViewMap((prev) => ({ ...prev, [c.id]: raw }));
  }

  function handleCopyContent(c: Contract) {
    if (!c.content) return;
    navigator.clipboard.writeText(c.content);
    setCopiedId(c.id);
    setTimeout(() => setCopiedId((prev) => (prev === c.id ? null : prev)), 1800);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiFetch(`/api/v1/projects/${project.id}/contracts`, {
        method: "POST",
        body: JSON.stringify({ title, slug, summary, content }),
      });
      setShowNew(false);
      setTitle("");
      setSlug("");
      setSummary("");
      setContent("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("contracts.createFailed"));
    }
  }

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setError("");
    try {
      await apiFetch(`/api/v1/projects/${project.id}/contracts/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title, summary, content, change_note: changeNote }),
      });
      setEditing(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("contracts.updateFailed"));
    }
  }

  return (
    <div className="space-y-6">
      {/* Sub-navigation switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-xl border border-zinc-200 bg-zinc-100/80 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setSection("guides")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition ${
              section === "guides"
                ? "bg-white text-zinc-950 shadow-xs"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>{t("contracts.tabGuides")}</span>
            <span className="text-[11px] font-mono text-zinc-400 tabular-nums">{contracts.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setSection("conflicts")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition ${
              section === "conflicts"
                ? "bg-white text-zinc-950 shadow-xs"
                : "text-zinc-600 hover:text-zinc-950"
            }`}
          >
            <AlertOctagon
              className={`w-3.5 h-3.5 ${openConflictsCount > 0 ? "text-rose-600" : ""}`}
            />
            <span>{t("contracts.tabConflicts")}</span>
            {openConflictsCount > 0 ? (
              <span className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded bg-rose-50 text-rose-700 border border-rose-200">
                {openConflictsCount}
              </span>
            ) : (
              <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                {conflicts.length}
              </span>
            )}
          </button>
        </div>

        {section === "guides" && canWriteContract && (
          <button
            onClick={() => {
              setShowNew(true);
              setEditing(null);
              setTitle("");
              setSlug("");
              setSummary("");
              setContent("");
              setError("");
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 shrink-0 transition"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            {t("contracts.newBtn")}
          </button>
        )}
      </div>

      {section === "guides" ? (
        <div className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-zinc-700" />
              {t("contracts.sectionTitle")}
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">{t("contracts.sectionDesc")}</p>
          </div>

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {(showNew || editing) && (
            <form
              onSubmit={editing ? handleUpdate : handleCreate}
              className="bg-white rounded-xl border border-zinc-300 p-5 space-y-3 shadow-xs"
            >
              <div className="font-semibold text-sm text-zinc-950">
                {editing
                  ? t("contracts.editTitle", { title: editing.title, version: editing.version })
                  : t("contracts.createTitle")}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t("contracts.titlePlaceholder")}
                  className="rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
                />
                {!editing ? (
                  <input
                    required
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder={t("contracts.slugPlaceholder")}
                    className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-mono text-zinc-950 focus:border-zinc-900 focus:outline-none"
                  />
                ) : (
                  <input
                    value={changeNote}
                    onChange={(e) => setChangeNote(e.target.value)}
                    placeholder={t("contracts.changeNotePlaceholder")}
                    className="rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
                  />
                )}
              </div>
              <input
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder={t("contracts.summaryPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
              <textarea
                rows={7}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={t("contracts.contentPlaceholder")}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs font-mono text-zinc-950 focus:border-zinc-900 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowNew(false);
                    setEditing(null);
                  }}
                  className="px-3.5 py-1.5 text-xs rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-xs rounded-lg bg-zinc-900 text-white font-medium hover:bg-zinc-800"
                >
                  {editing ? t("contracts.publishVersionBtn") : t("contracts.saveBtn")}
                </button>
              </div>
            </form>
          )}

          {contracts.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-zinc-300 p-8 text-center text-xs text-zinc-500">
              {t("contracts.empty")}
            </div>
          ) : (
            contracts.map((c) => {
              const showRaw = isRawView(c);
              return (
                <div key={c.id} className="bg-white rounded-xl border border-zinc-200 p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-zinc-950">{c.title}</h3>
                        <span className="px-2 py-0.5 text-[11px] font-mono rounded-md bg-zinc-100 border border-zinc-200 text-zinc-800 tabular-nums">
                          v{c.version}
                        </span>
                        <span className="text-xs font-mono text-zinc-400">#{c.slug}</span>
                      </div>
                      {c.summary && <p className="text-xs text-zinc-500 mt-1 leading-relaxed">{c.summary}</p>}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5 text-[11px] font-medium">
                        <button
                          type="button"
                          onClick={() => toggleViewMode(c, false)}
                          className={`px-2 py-1 rounded-md transition ${
                            !showRaw ? "bg-white text-zinc-950 shadow-2xs" : "text-zinc-500 hover:text-zinc-900"
                          }`}
                        >
                          {t("contracts.viewRendered")}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleViewMode(c, true)}
                          className={`px-2 py-1 rounded-md transition ${
                            showRaw ? "bg-white text-zinc-950 shadow-2xs" : "text-zinc-500 hover:text-zinc-900"
                          }`}
                        >
                          {t("contracts.viewRaw")}
                        </button>
                      </div>

                      {c.content && (
                        <button
                          type="button"
                          onClick={() => handleCopyContent(c)}
                          title={t("contracts.copyContent")}
                          className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-zinc-200 text-zinc-700 hover:bg-zinc-50 transition"
                        >
                          {copiedId === c.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-zinc-500" />
                          )}
                        </button>
                      )}

                      {canWriteContract && (
                        <button
                          onClick={() => {
                            setEditing(c);
                            setShowNew(false);
                            setTitle(c.title);
                            setSummary(c.summary);
                            setContent(c.content);
                            setChangeNote("");
                          }}
                          className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-zinc-200 text-zinc-700 hover:bg-zinc-50 shrink-0 transition"
                        >
                          <History className="w-3.5 h-3.5 text-zinc-500" />
                          {t("contracts.reviseBtn")}
                        </button>
                      )}
                    </div>
                  </div>

                  {!c.content ? (
                    <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-4 text-xs text-zinc-400">
                      {t("common.noContent")}
                    </div>
                  ) : showRaw ? (
                    <pre className="rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-100 p-4 text-xs font-mono overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-96 overflow-y-auto">
                      {c.content}
                    </pre>
                  ) : (
                    <div className="rounded-lg bg-zinc-50/70 border border-zinc-200 p-4 max-h-96 overflow-y-auto">
                      <SimpleMarkdownView markdown={c.content} />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 flex items-center gap-2">
              <AlertOctagon className="w-4 h-4 text-rose-600" />
              {t("conflicts.ledgerTitle")}
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">{t("conflicts.ledgerDesc")}</p>
          </div>

          {conflicts.length === 0 ? (
            <div className="bg-white rounded-xl border border-zinc-200 p-8 text-center">
              <ShieldCheck className="w-7 h-7 text-emerald-600 mx-auto mb-2" />
              <div className="text-xs font-semibold text-zinc-900">{t("conflicts.emptyTitle")}</div>
              <p className="text-xs text-zinc-500 mt-1">{t("conflicts.emptyDesc")}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {conflicts.map((cf) => {
                const borderAccent =
                  cf.resolution_status === "waived"
                    ? "border-l-amber-500"
                    : cf.resolution_status === "resolved"
                      ? "border-l-emerald-500"
                      : "border-l-rose-500";

                return (
                  <div
                    key={cf.id}
                    className={`bg-white rounded-xl border border-zinc-200 border-l-4 ${borderAccent} p-4 text-xs space-y-2.5`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-800 border border-zinc-200">
                        {cf.conflict_type}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-medium ${
                          cf.resolution_status === "waived"
                            ? "bg-amber-50 text-amber-800 border-amber-200"
                            : cf.resolution_status === "resolved"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-rose-50 text-rose-700 border-rose-200"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            cf.resolution_status === "waived"
                              ? "bg-amber-500"
                              : cf.resolution_status === "resolved"
                                ? "bg-emerald-500"
                                : "bg-rose-500"
                          }`}
                        />
                        {cf.resolution_status === "waived"
                          ? t("conflicts.statusWaived")
                          : cf.resolution_status === "resolved"
                            ? t("conflicts.statusResolved")
                            : t("conflicts.statusBlocked")}
                      </span>
                    </div>
                    <p className="text-zinc-700 leading-relaxed">{formatConflictMessage(cf, taskMap)}</p>
                    {cf.overlapping_scopes.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {cf.overlapping_scopes.map((s) => (
                          <code key={s} className="scope-chip">
                            {s}
                          </code>
                        ))}
                      </div>
                    )}
                    {cf.resolution_note && (
                      <div className="bg-amber-50/70 border border-amber-200/80 rounded-lg p-2.5 text-amber-900">
                        {t("conflicts.resolutionNote", { note: cf.resolution_note })}
                      </div>
                    )}
                    <div className="text-[11px] font-mono text-zinc-400 tabular-nums">
                      {formatDateTime(cf.created_at)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
