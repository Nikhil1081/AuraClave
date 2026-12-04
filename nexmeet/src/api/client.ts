/**
 * The single place that talks to the AuraClave API.
 *
 * Responsibilities kept here on purpose, so no component has to think about
 * them: the base URL, the `{ data, meta }` envelope, bearer tokens, and
 * refreshing an expired access token exactly once even when several requests
 * fail at the same moment.
 */

const ACCESS_KEY = "auraclave.accessToken";
const REFRESH_KEY = "auraclave.refreshToken";
const USER_KEY = "auraclave.user";

export interface ApiErrorDetail {
  field: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: ApiErrorDetail[];

  constructor(status: number, code: string, message: string, details?: ApiErrorDetail[]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** True when the server is reachable but an integration is not set up. */
  get isUnavailable(): boolean {
    return this.status === 503 || this.code === "service_unavailable";
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  /** A message to put in front of the user, field errors folded in. */
  get displayMessage(): string {
    if (!this.details?.length) return this.message;
    return `${this.message} ${this.details.map((detail) => detail.message).join(" ")}`.trim();
  }
}

export function apiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL as string | undefined;
  if (configured && configured.trim()) return configured.trim().replace(/\/$/, "");
  // Empty base means same-origin, which is what the Vite dev proxy expects.
  return "";
}

export const tokens = {
  access(): string | null {
    try {
      return localStorage.getItem(ACCESS_KEY);
    } catch {
      return null;
    }
  },
  refresh(): string | null {
    try {
      return localStorage.getItem(REFRESH_KEY);
    } catch {
      return null;
    }
  },
  set(accessToken: string, refreshToken: string): void {
    try {
      localStorage.setItem(ACCESS_KEY, accessToken);
      localStorage.setItem(REFRESH_KEY, refreshToken);
    } catch {
      // Private browsing with storage disabled: the session lasts this page.
    }
  },
  clear(): void {
    try {
      localStorage.removeItem(ACCESS_KEY);
      localStorage.removeItem(REFRESH_KEY);
      localStorage.removeItem(USER_KEY);
    } catch {
      // Nothing to clean up.
    }
  },
  cachedUser<T>(): T | null {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  },
  cacheUser(user: unknown): void {
    try {
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } catch {
      // Not important enough to surface.
    }
  }
};

type Listener = () => void;
const signOutListeners = new Set<Listener>();

/** Lets AuthContext react when a refresh fails and the session is over. */
export function onForcedSignOut(listener: Listener): () => void {
  signOutListeners.add(listener);
  return () => signOutListeners.delete(listener);
}

function forceSignOut(): void {
  tokens.clear();
  for (const listener of signOutListeners) listener();
}

/**
 * One refresh in flight at a time. Without this, five concurrent 401s would
 * each try to rotate the refresh token, and four of them would be rejected as
 * replays — logging the user out mid-session.
 */
let refreshInFlight: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const refreshToken = tokens.refresh();
    if (!refreshToken) return false;

    try {
      const response = await fetch(`${apiBaseUrl()}/api/v1/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken })
      });

      if (!response.ok) return false;
      const payload = (await response.json()) as {
        data: { accessToken: string; refreshToken: string; user: unknown };
      };
      tokens.set(payload.data.accessToken, payload.data.refreshToken);
      tokens.cacheUser(payload.data.user);
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Set for endpoints that work signed out. */
  anonymous?: boolean;
}

export interface ApiResult<T> {
  data: T;
  meta?: Record<string, unknown>;
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  const url = `${apiBaseUrl()}/api/v1${path.startsWith("/") ? path : `/${path}`}`;
  if (!query) return url;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `${url}?${serialized}` : url;
}

async function parse(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
  const text = await response.text();
  return text ? { error: { code: "bad_response", message: text.slice(0, 300) } } : null;
}

async function send<T>(path: string, options: RequestOptions, isRetry: boolean): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  if (!options.anonymous) {
    const token = tokens.access();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    // A Render free instance can take 30-60s to wake from sleep, and this is
    // what the user sees while that happens.
    throw new ApiError(
      0,
      "network_error",
      "Could not reach the AuraClave server. It may be starting up — try again in a moment."
    );
  }

  const payload = (await parse(response)) as
    | { data?: T; meta?: Record<string, unknown>; error?: { code: string; message: string; details?: ApiErrorDetail[] } }
    | null;

  if (response.ok) {
    return { data: (payload?.data ?? payload) as T, meta: payload?.meta };
  }

  // One refresh attempt, then give up and sign out rather than looping.
  if (response.status === 401 && !isRetry && !options.anonymous && tokens.refresh()) {
    const refreshed = await refreshSession();
    if (refreshed) return send<T>(path, options, true);
    forceSignOut();
  }

  throw new ApiError(
    response.status,
    payload?.error?.code ?? "error",
    payload?.error?.message ?? `Request failed with status ${response.status}.`,
    payload?.error?.details
  );
}

export function request<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
  return send<T>(path, options, false);
}

/** For the common case where only the payload matters. */
export async function requestData<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const result = await request<T>(path, options);
  return result.data;
}
