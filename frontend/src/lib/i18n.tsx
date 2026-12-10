"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Languages } from "lucide-react";

import { MESSAGES, type Locale, type TranslationKey } from "@/lib/messages";
import type { TaskCommentType, TaskItem } from "@/lib/types";

export type { Locale, TranslationKey };

export interface ConflictMessageInput {
  conflict_type: string;
  task_id?: string | null;
  related_task_id?: string | null;
  related_task_title?: string | null;
  overlapping_scopes?: string[];
  message?: string;
}

export const LOCALE_STORAGE_KEY = "acg_locale";

interface StatusMeta {
  label: string;
  color: string;
}

interface CommentTypeMeta {
  label: string;
  color: string;
  activeColor: string;
  hint: string;
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  formatDateTime: (value?: string | null, options?: Intl.DateTimeFormatOptions) => string;
  getRoleLabel: (role: string, short?: boolean) => string;
  getStatusMeta: (status: string) => StatusMeta;
  getCommentTypeMeta: (type: TaskCommentType) => CommentTypeMeta;
  formatConflictMessage: (
    conflict: ConflictMessageInput,
    taskMap?: Map<string, Pick<TaskItem, "title" | "exclusive_scopes">>
  ) => string;
}

const STATUS_COLORS: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700 border-slate-200",
  blocked: "bg-amber-50 text-amber-800 border-amber-200",
  ready: "bg-sky-50 text-sky-700 border-sky-200",
  in_progress: "bg-indigo-50 text-indigo-700 border-indigo-200",
  in_review: "bg-purple-50 text-purple-700 border-purple-200",
  done: "bg-emerald-50 text-emerald-700 border-emerald-200",
  rejected: "bg-rose-50 text-rose-700 border-rose-200",
};

const STATUS_LABELS: Record<Locale, Record<string, string>> = {
  zh: {
    draft: "草稿",
    blocked: "等待前置",
    ready: "可认领",
    in_progress: "进行中",
    in_review: "待验收",
    done: "已完成",
    rejected: "被打回",
  },
  en: {
    draft: "Draft",
    blocked: "Blocked",
    ready: "Ready",
    in_progress: "In Progress",
    in_review: "In Review",
    done: "Done",
    rejected: "Rejected",
  },
};

const ROLE_LABELS_BY_LOCALE: Record<Locale, Record<string, { full: string; short: string }>> = {
  zh: {
    owner: { full: "创建者 (Owner)", short: "创建者" },
    pm: { full: "项目经理 (PM)", short: "项目经理" },
    contributor: { full: "参与方 (Contributor)", short: "参与方" },
    reviewer: { full: "验收方 (Reviewer)", short: "验收方" },
  },
  en: {
    owner: { full: "Owner", short: "Owner" },
    pm: { full: "Project Manager (PM)", short: "PM" },
    contributor: { full: "Contributor", short: "Contributor" },
    reviewer: { full: "Reviewer", short: "Reviewer" },
  },
};

const COMMENT_TYPE_STYLES: Record<TaskCommentType, { color: string; activeColor: string }> = {
  discussion: {
    color: "bg-sky-50 text-sky-700 border-sky-200",
    activeColor: "bg-sky-600 text-white border-sky-600",
  },
  blocker: {
    color: "bg-rose-50 text-rose-700 border-rose-200",
    activeColor: "bg-rose-600 text-white border-rose-600",
  },
  contract_change_request: {
    color: "bg-amber-50 text-amber-800 border-amber-200",
    activeColor: "bg-amber-600 text-white border-amber-600",
  },
};

const I18nContext = createContext<I18nContextValue | null>(null);

function isValidLocale(value: string | null): value is Locale {
  return value === "zh" || value === "en";
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  // Always start with "zh" so SSR markup matches initial client hydration
  const [locale, setLocaleState] = useState<Locale>("zh");

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (isValidLocale(stored)) {
        setLocaleState(stored);
      }
    } catch {
      // Ignore storage access failures in restricted contexts
    }

    function handleStorage(e: StorageEvent) {
      if (e.key === LOCALE_STORAGE_KEY && isValidLocale(e.newValue)) {
        setLocaleState(e.newValue);
      }
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
    document.title =
      locale === "en"
        ? "Agent Coop Gateway · Multi-User, Multi-Agent Collaboration Gateway"
        : "Agent Coop Gateway · 多人多 Agent 项目协作网关";
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: Locale = prev === "zh" ? "en" : "zh";
      try {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>): string => {
      const template = MESSAGES[locale][key] ?? MESSAGES.zh[key];
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (_, name: string) =>
        Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : `{${name}}`
      );
    },
    [locale]
  );

  const formatDateTime = useCallback(
    (value?: string | null, options?: Intl.DateTimeFormatOptions): string => {
      if (!value) return "";
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return value;
      return date.toLocaleString(locale === "en" ? "en-US" : "zh-CN", options);
    },
    [locale]
  );

  const getRoleLabel = useCallback(
    (role: string, short = false): string => {
      const entry = ROLE_LABELS_BY_LOCALE[locale][role];
      if (!entry) return role;
      return short ? entry.short : entry.full;
    },
    [locale]
  );

  const getStatusMeta = useCallback(
    (status: string): StatusMeta => {
      const label = STATUS_LABELS[locale][status] || status;
      const color = STATUS_COLORS[status] || "bg-slate-100 text-slate-700 border-slate-200";
      return { label, color };
    },
    [locale]
  );

  const getCommentTypeMeta = useCallback(
    (type: TaskCommentType): CommentTypeMeta => {
      const style = COMMENT_TYPE_STYLES[type] || COMMENT_TYPE_STYLES.discussion;
      if (type === "blocker") {
        return {
          ...style,
          label: t("comments.typeBlockerLabel"),
          hint: t("comments.typeBlockerHint"),
        };
      }
      if (type === "contract_change_request") {
        return {
          ...style,
          label: t("comments.typeContractLabel"),
          hint: t("comments.typeContractHint"),
        };
      }
      return {
        ...style,
        label: t("comments.typeDiscussionLabel"),
        hint: t("comments.typeDiscussionHint"),
      };
    },
    [t]
  );

  const formatConflictMessage = useCallback(
    (
      conflict: ConflictMessageInput,
      taskMap?: Map<string, Pick<TaskItem, "title" | "exclusive_scopes">>
    ): string => {
      if (locale === "zh" && conflict.message) {
        return conflict.message;
      }
      const fallback = t("conflicts.unknownTask");
      const primaryTask = conflict.task_id ? taskMap?.get(conflict.task_id) : undefined;
      const relatedTask = conflict.related_task_id ? taskMap?.get(conflict.related_task_id) : undefined;
      const primary = primaryTask?.title || conflict.task_id || fallback;
      const related = conflict.related_task_title || relatedTask?.title || conflict.related_task_id || fallback;
      const scopes = (conflict.overlapping_scopes || []).join(", ");

      switch (conflict.conflict_type) {
        case "scope_overlap":
          return t("conflicts.msgScopeOverlap", { primary, related, scopes });
        case "parent_scope_violation":
          return t("conflicts.msgParentScopeViolation", { primary, related, scopes });
        case "cycle_dependency":
          return t("conflicts.msgCycleDependency");
        case "out_of_bounds_change": {
          const allowed = primaryTask?.exclusive_scopes?.join(", ");
          return allowed
            ? t("conflicts.msgOutOfBoundsWithAllowed", { primary, scopes, allowed })
            : t("conflicts.msgOutOfBounds", { primary, scopes });
        }
        default:
          return conflict.message || conflict.conflict_type;
      }
    },
    [locale, t]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t,
      formatDateTime,
      getRoleLabel,
      getStatusMeta,
      getCommentTypeMeta,
      formatConflictMessage,
    }),
    [
      locale,
      setLocale,
      toggleLocale,
      t,
      formatDateTime,
      getRoleLabel,
      getStatusMeta,
      getCommentTypeMeta,
      formatConflictMessage,
    ]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return ctx;
}

export function LanguageToggle({ className = "" }: { className?: string }) {
  const { locale, setLocale, t } = useI18n();

  return (
    <div
      role="group"
      aria-label={t("common.languageToggleAria")}
      className={`inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 text-xs font-medium shrink-0 ${className}`}
    >
      <Languages className="w-3.5 h-3.5 text-slate-500 ml-1.5 mr-1 shrink-0" />
      <button
        type="button"
        onClick={() => setLocale("zh")}
        aria-pressed={locale === "zh"}
        className={`px-2 py-1 rounded-md transition ${
          locale === "zh"
            ? "bg-white text-indigo-700 shadow-xs font-semibold"
            : "text-slate-600 hover:text-slate-900"
        }`}
      >
        中文
      </button>
      <button
        type="button"
        onClick={() => setLocale("en")}
        aria-pressed={locale === "en"}
        className={`px-2 py-1 rounded-md transition ${
          locale === "en"
            ? "bg-white text-indigo-700 shadow-xs font-semibold"
            : "text-slate-600 hover:text-slate-900"
        }`}
      >
        EN
      </button>
    </div>
  );
}
