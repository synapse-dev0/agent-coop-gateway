"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, CheckCheck, RefreshCw, X } from "lucide-react";

import { apiFetch, getApiBase, getStoredToken } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { formatNotificationContent, getNotificationTabLabelKey } from "@/lib/messages";
import type {
  NotificationItem,
  NotificationListResponse,
  NotificationReadAllResponse,
} from "@/lib/types";

export interface NotificationBellProps {
  currentProjectId?: string;
  onSelectTab?: (tab: string) => void;
  onRefreshProject?: () => Promise<void>;
}

const VALID_TARGET_TABS = new Set(["overview", "tasks", "contracts", "reviews", "team"]);

const SEVERITY_DOT_CLASS: Record<string, string> = {
  error: "bg-rose-500",
  warning: "bg-amber-500",
  success: "bg-emerald-500",
  info: "bg-sky-500",
};

const TAB_PILL_CLASS: Record<string, string> = {
  overview: "bg-slate-100 text-slate-700 border-slate-200",
  tasks: "bg-indigo-50 text-indigo-700 border-indigo-200",
  contracts: "bg-amber-50 text-amber-800 border-amber-200",
  reviews: "bg-purple-50 text-purple-700 border-purple-200",
  team: "bg-sky-50 text-sky-700 border-sky-200",
};

export default function NotificationBell({
  currentProjectId,
  onSelectTab,
  onRefreshProject,
}: NotificationBellProps) {
  const router = useRouter();
  const { locale, t, formatDateTime } = useI18n();

  const [open, setOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<"all" | "unread">("all");
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [markingAll, setMarkingAll] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const currentProjectIdRef = useRef(currentProjectId);
  const onRefreshProjectRef = useRef(onRefreshProject);

  useEffect(() => {
    currentProjectIdRef.current = currentProjectId;
  }, [currentProjectId]);

  useEffect(() => {
    onRefreshProjectRef.current = onRefreshProject;
  }, [onRefreshProject]);

  const fetchNotifications = useCallback(async () => {
    if (!getStoredToken()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<NotificationListResponse>("/api/v1/notifications?limit=30");
      const nextItems = Array.isArray(data.items) ? data.items : [];
      seenIdsRef.current = new Set(nextItems.map((item) => item.id));
      setItems(nextItems);
      setUnreadCount(typeof data.unread_count === "number" ? data.unread_count : 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("notifications.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }

    fetchNotifications();

    const es = new EventSource(
      `${getApiBase()}/api/v1/notifications/stream?token=${encodeURIComponent(token)}`
    );

    es.addEventListener("connected", () => {
      setSseConnected(true);
    });

    es.addEventListener("notification.created", (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data) as
          | { notification?: NotificationItem }
          | NotificationItem;
        const incoming =
          parsed && typeof parsed === "object" && "notification" in parsed
            ? parsed.notification
            : (parsed as NotificationItem);
        if (!incoming || typeof incoming.id !== "string") return;

        const alreadySeen = seenIdsRef.current.has(incoming.id);
        seenIdsRef.current.add(incoming.id);

        setItems((prev) => {
          const withoutDup = prev.filter((item) => item.id !== incoming.id);
          return [incoming, ...withoutDup].slice(0, 50);
        });

        if (!alreadySeen && !incoming.is_read) {
          setUnreadCount((prev) => prev + 1);
        }

        if (
          currentProjectIdRef.current &&
          incoming.project_id === currentProjectIdRef.current &&
          onRefreshProjectRef.current
        ) {
          onRefreshProjectRef.current().catch(() => {});
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });

    es.onerror = () => {
      setSseConnected(false);
    };

    return () => {
      es.close();
    };
  }, [fetchNotifications]);

  useEffect(() => {
    if (!open) return;

    function handleMouseDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function formatRelativeTime(isoString: string): string {
    const timestamp = new Date(isoString).getTime();
    if (Number.isNaN(timestamp)) return "";
    const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (diffSeconds < 60) return t("notifications.timeJustNow");
    const diffMinutes = Math.floor(diffSeconds / 60);
    if (diffMinutes < 60) return t("notifications.timeMinutesAgo", { count: diffMinutes });
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) return t("notifications.timeHoursAgo", { count: diffHours });
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays <= 7) return t("notifications.timeDaysAgo", { count: diffDays });
    return formatDateTime(isoString);
  }

  async function handleMarkAllRead() {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    setError("");
    try {
      await apiFetch<NotificationReadAllResponse>("/api/v1/notifications/read-all", {
        method: "POST",
      });
      const nowIso = new Date().toISOString();
      setItems((prev) =>
        prev.map((item) => (item.is_read ? item : { ...item, is_read: true, read_at: nowIso }))
      );
      setUnreadCount(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("notifications.actionFailed"));
    } finally {
      setMarkingAll(false);
    }
  }

  async function handleNotificationClick(item: NotificationItem) {
    if (!item.is_read) {
      const nowIso = new Date().toISOString();
      setItems((prev) =>
        prev.map((entry) =>
          entry.id === item.id ? { ...entry, is_read: true, read_at: nowIso } : entry
        )
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
      try {
        await apiFetch<NotificationItem>(`/api/v1/notifications/${item.id}/read`, {
          method: "POST",
        });
      } catch {
        // Keep navigation responsive even if read request encounters transient network error
      }
    }

    setOpen(false);
    const targetTab = VALID_TARGET_TABS.has(item.target_tab) ? item.target_tab : "overview";

    if (currentProjectId && item.project_id === currentProjectId && onSelectTab) {
      onSelectTab(targetTab);
      return;
    }

    router.push(`/projects/${item.project_id}?tab=${encodeURIComponent(targetTab)}`);
  }

  const visibleItems = useMemo(() => {
    if (filterMode === "unread") {
      return items.filter((item) => !item.is_read);
    }
    return items;
  }, [items, filterMode]);

  const badgeText = unreadCount > 99 ? "99+" : String(unreadCount);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={t("notifications.bellAria", { count: unreadCount })}
        aria-expanded={open}
        title={t("notifications.bellTitle")}
        className={`relative inline-flex items-center justify-center h-9 w-9 rounded-lg border transition ${
          open
            ? "bg-indigo-50 border-indigo-300 text-indigo-700"
            : "bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50"
        }`}
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold leading-[18px] text-center shadow-xs ring-2 ring-white">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[360px] sm:w-[410px] max-w-[calc(100vw-2rem)] rounded-2xl bg-white border border-slate-200 shadow-2xl z-50 overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="text-sm font-bold text-slate-900 truncate">
                {t("notifications.drawerTitle")}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full border shrink-0 ${
                  sseConnected
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-100 text-slate-500 border-slate-200"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    sseConnected ? "bg-emerald-500" : "bg-slate-400"
                  }`}
                />
                {sseConnected ? t("notifications.live") : t("notifications.reconnecting")}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={fetchNotifications}
                title={t("common.refresh")}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                title={t("common.close")}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Filter & Mark All Read */}
          <div className="px-4 py-2 border-b border-slate-100 flex items-center justify-between gap-2 bg-white">
            <div className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setFilterMode("all")}
                className={`px-2.5 py-1 rounded-md transition ${
                  filterMode === "all"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t("notifications.filterAll")} ({items.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("unread")}
                className={`px-2.5 py-1 rounded-md transition ${
                  filterMode === "unread"
                    ? "bg-white text-indigo-700 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t("notifications.filterUnread")} ({unreadCount})
              </button>
            </div>

            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={markingAll || unreadCount === 0}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-800 disabled:text-slate-400 disabled:cursor-not-allowed px-2 py-1 rounded-md hover:bg-indigo-50 transition"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              {markingAll ? t("notifications.markingAll") : t("notifications.markAllRead")}
            </button>
          </div>

          {error && (
            <div className="px-4 py-2 bg-rose-50 border-b border-rose-100 text-xs text-rose-700 flex items-center justify-between gap-2">
              <span className="truncate">{error}</span>
              <button
                type="button"
                onClick={fetchNotifications}
                className="font-medium underline shrink-0"
              >
                {t("common.retry")}
              </button>
            </div>
          )}

          {/* List */}
          <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
            {loading && items.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-500">
                {t("notifications.loading")}
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="py-10 px-6 text-center">
                <Bell className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <div className="text-sm font-semibold text-slate-700">
                  {filterMode === "unread"
                    ? t("notifications.emptyUnread")
                    : t("notifications.emptyAll")}
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  {filterMode === "unread"
                    ? t("notifications.emptyUnreadDesc")
                    : t("notifications.emptyAllDesc")}
                </p>
              </div>
            ) : (
              visibleItems.map((item) => {
                const { title, message } = formatNotificationContent(item, locale);
                const severityDot = SEVERITY_DOT_CLASS[item.severity] || SEVERITY_DOT_CLASS.info;
                const tabKey = getNotificationTabLabelKey(item.target_tab);
                const tabClass = TAB_PILL_CLASS[item.target_tab] || TAB_PILL_CLASS.overview;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNotificationClick(item)}
                    className={`w-full text-left px-4 py-3 transition hover:bg-slate-50 flex items-start gap-2.5 ${
                      item.is_read ? "bg-white" : "bg-indigo-50/40"
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${severityDot}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-500 truncate">
                          {item.project_name || t("notifications.unknownProject")}
                        </span>
                        <span
                          className="text-[11px] text-slate-400 shrink-0"
                          title={formatDateTime(item.created_at)}
                        >
                          {formatRelativeTime(item.created_at)}
                        </span>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-xs leading-snug ${
                            item.is_read
                              ? "font-medium text-slate-800"
                              : "font-semibold text-slate-900"
                          }`}
                        >
                          {title}
                        </p>
                        {!item.is_read && (
                          <span
                            className="w-2 h-2 rounded-full bg-indigo-600 mt-1 shrink-0"
                            aria-label={t("notifications.unreadDotAria")}
                          />
                        )}
                      </div>
                      {message && (
                        <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                          {message}
                        </p>
                      )}
                      <div className="pt-0.5">
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium rounded border ${tabClass}`}
                        >
                          {t(tabKey)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
