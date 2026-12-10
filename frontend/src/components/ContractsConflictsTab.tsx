"use client";

import { useState } from "react";
import { AlertOctagon, BookOpen, FilePlus2, History, ShieldCheck } from "lucide-react";

import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ConflictRecord, Contract, Project, TaskItem } from "@/lib/types";

interface Props {
  project: Project;
  contracts: Contract[];
  conflicts: ConflictRecord[];
  tasks?: TaskItem[];
  onRefresh: () => Promise<void>;
}

export default function ContractsConflictsTab({ project, contracts, conflicts, tasks = [], onRefresh }: Props) {
  const { t, formatDateTime, formatConflictMessage } = useI18n();
  const taskMap = new Map(tasks.map((tItem) => [tItem.id, tItem]));
  const canWriteContract = project.my_permissions.includes("contract:write");
  const [showNew, setShowNew] = useState(false);
  const [editing, setEditing] = useState<Contract | null>(null);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [changeNote, setChangeNote] = useState("");
  const [error, setError] = useState("");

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
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Contracts Column */}
      <div className="lg:col-span-2 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-indigo-600" />
              {t("contracts.sectionTitle")}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{t("contracts.sectionDesc")}</p>
          </div>
          {canWriteContract && (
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 shrink-0"
            >
              <FilePlus2 className="w-4 h-4" />
              {t("contracts.newBtn")}
            </button>
          )}
        </div>

        {error && (
          <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">{error}</div>
        )}

        {(showNew || editing) && (
          <form
            onSubmit={editing ? handleUpdate : handleCreate}
            className="bg-white rounded-2xl border border-indigo-200 p-5 space-y-3 shadow-sm"
          >
            <div className="font-semibold text-sm text-slate-900">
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
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {!editing ? (
                <input
                  required
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder={t("contracts.slugPlaceholder")}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              ) : (
                <input
                  value={changeNote}
                  onChange={(e) => setChangeNote(e.target.value)}
                  placeholder={t("contracts.changeNotePlaceholder")}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              )}
            </div>
            <input
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={t("contracts.summaryPlaceholder")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <textarea
              rows={7}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t("contracts.contentPlaceholder")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowNew(false);
                  setEditing(null);
                }}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 text-slate-600"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                {editing ? t("contracts.publishVersionBtn") : t("contracts.saveBtn")}
              </button>
            </div>
          </form>
        )}

        {contracts.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            {t("contracts.empty")}
          </div>
        ) : (
          contracts.map((c) => (
            <div key={c.id} className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-bold text-slate-900">{c.title}</h3>
                    <span className="px-2 py-0.5 text-xs font-mono rounded-full bg-indigo-50 text-indigo-700">
                      v{c.version}
                    </span>
                    <span className="text-xs font-mono text-slate-400">#{c.slug}</span>
                  </div>
                  {c.summary && <p className="text-xs text-slate-500 mt-1">{c.summary}</p>}
                </div>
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
                    className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 shrink-0"
                  >
                    <History className="w-3.5 h-3.5" />
                    {t("contracts.reviseBtn")}
                  </button>
                )}
              </div>
              <pre className="mt-3 rounded-xl bg-slate-900 text-slate-100 p-4 text-xs overflow-x-auto whitespace-pre-wrap">
                {c.content || t("common.noContent")}
              </pre>
            </div>
          ))
        )}
      </div>

      {/* Conflicts Ledger Column */}
      <div className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <AlertOctagon className="w-5 h-5 text-rose-600" />
            {t("conflicts.ledgerTitle")}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">{t("conflicts.ledgerDesc")}</p>
        </div>

        {conflicts.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center">
            <ShieldCheck className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
            <div className="text-sm font-medium text-slate-700">{t("conflicts.emptyTitle")}</div>
            <p className="text-xs text-slate-500 mt-1">{t("conflicts.emptyDesc")}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {conflicts.map((cf) => (
              <div key={cf.id} className="bg-white rounded-xl border border-slate-200 p-4 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-100">
                    {cf.conflict_type}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full font-medium ${
                      cf.resolution_status === "waived"
                        ? "bg-amber-50 text-amber-800"
                        : cf.resolution_status === "resolved"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-rose-100 text-rose-800"
                    }`}
                  >
                    {cf.resolution_status === "waived"
                      ? t("conflicts.statusWaived")
                      : cf.resolution_status === "resolved"
                        ? t("conflicts.statusResolved")
                        : t("conflicts.statusBlocked")}
                  </span>
                </div>
                <p className="text-slate-700 leading-relaxed">{formatConflictMessage(cf, taskMap)}</p>
                {cf.overlapping_scopes.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {cf.overlapping_scopes.map((s) => (
                      <span key={s} className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-slate-700">
                        {s}
                      </span>
                    ))}
                  </div>
                )}
                {cf.resolution_note && (
                  <div className="bg-amber-50 border border-amber-100 rounded p-2 text-amber-900">
                    {t("conflicts.resolutionNote", { note: cf.resolution_note })}
                  </div>
                )}
                <div className="text-slate-400">{formatDateTime(cf.created_at)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
