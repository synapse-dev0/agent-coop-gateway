const CONFIGURED_API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "").trim().replace(/\/+$/, "");

const TOKEN_KEY = "acg_access_token";
const USER_KEY = "acg_user";

export function getApiBase(): string {
  return CONFIGURED_API_BASE;
}

export function getPublicApiUrl(): string {
  if (CONFIGURED_API_BASE) return CONFIGURED_API_BASE;
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return "http://localhost:8100";
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthSession(token: string, user: unknown): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function getStoredUser<T>(): T | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export const RATE_LIMITED_EVENT = "acg:rate-limited";

export class ApiError extends Error {
  status: number;
  detail: unknown;
  retryAfterSeconds?: number;
  bucket?: string;
  constructor(
    status: number,
    message: string,
    detail?: unknown,
    extra?: { retryAfterSeconds?: number; bucket?: string }
  ) {
    super(message);
    this.status = status;
    this.detail = detail;
    this.retryAfterSeconds = extra?.retryAfterSeconds;
    this.bucket = extra?.bucket;
  }
}

function parseRetryAfterSeconds(headerValue: string | null, bodyValue: unknown): number | undefined {
  if (typeof bodyValue === "number" && Number.isFinite(bodyValue) && bodyValue >= 0) {
    return Math.ceil(bodyValue);
  }
  if (typeof bodyValue === "string" && bodyValue.trim()) {
    const parsedNum = Number(bodyValue.trim());
    if (Number.isFinite(parsedNum) && parsedNum >= 0) {
      return Math.ceil(parsedNum);
    }
  }
  if (headerValue && headerValue.trim()) {
    const trimmed = headerValue.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric >= 0) {
      return Math.ceil(numeric);
    }
    const targetMs = Date.parse(trimmed);
    if (!Number.isNaN(targetMs)) {
      return Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
    }
  }
  return undefined;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  requireAuth = true
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (requireAuth) {
    const token = getStoredToken();
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
  }

  const resp = await fetch(`${CONFIGURED_API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (resp.status === 204) {
    return undefined as T;
  }

  const text = await resp.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!resp.ok) {
    const bodyObj =
      parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    const detail = bodyObj && "detail" in bodyObj ? bodyObj.detail : parsed;
    const isEn = typeof window !== "undefined" && localStorage.getItem("acg_locale") === "en";
    let msg = isEn ? `Request failed (${resp.status})` : `请求失败 (${resp.status})`;
    if (typeof detail === "string") {
      msg = detail;
    } else if (detail && typeof detail === "object" && "message" in detail) {
      msg = String((detail as { message: string }).message);
    }

    if (resp.status === 429) {
      const retryAfterSeconds = parseRetryAfterSeconds(
        resp.headers.get("Retry-After"),
        bodyObj?.retry_after_seconds
      );
      const bucket =
        typeof bodyObj?.bucket === "string" && bodyObj.bucket.trim()
          ? bodyObj.bucket.trim()
          : undefined;
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent(RATE_LIMITED_EVENT, {
            detail: { retryAfterSeconds, bucket },
          })
        );
      }
      throw new ApiError(resp.status, msg, detail, { retryAfterSeconds, bucket });
    }

    throw new ApiError(resp.status, msg, detail);
  }

  return parsed as T;
}
