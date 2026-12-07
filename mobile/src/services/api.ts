import AsyncStorage from "@react-native-async-storage/async-storage";

const BASE_URL = (process.env.EXPO_PUBLIC_API_BASE_URL ?? "").replace(/\/+$/, "");
const FALLBACK_URL = (process.env.EXPO_PUBLIC_API_FALLBACK_URL ?? "").replace(/\/+$/, "");
const ACCESS_KEY = "@pagalpagal/access-token";
const REFRESH_KEY = "@pagalpagal/refresh-token";

/** True only when EXPO_PUBLIC_API_BASE_URL is set; otherwise the UI stays in mock mode. */
export const apiConfigured = BASE_URL.length > 0;

export type SessionTokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn?: string;
  refreshExpiresAt?: string;
};

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function apiFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string } = {},
  canRetry = true
): Promise<T> {
  if (!apiConfigured) throw new ApiError("API_NOT_CONFIGURED", "Backend URL is not configured.", 0);
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  async function call(base: string): Promise<Response> {
    const token = options.token ?? (await getAccessToken());
    if (token) headers.Authorization = `Bearer ${token}`;
    else delete headers.Authorization;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      return await fetch(`${base}${path}`, {
        method: options.method ?? "GET",
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  let response: Response;
  try {
    response = await call(BASE_URL);
  } catch {
    if (!FALLBACK_URL || FALLBACK_URL === BASE_URL) {
      throw new ApiError(
        "NETWORK_ERROR",
        `Could not reach ${new URL(BASE_URL).host}. Check your connection.`,
        0
      );
    }
    try {
      response = await call(FALLBACK_URL);
    } catch {
      throw new ApiError(
        "NETWORK_ERROR",
        `Could not reach ${new URL(BASE_URL).host} or ${new URL(FALLBACK_URL).host}. Check your connection.`,
        0
      );
    }
  }

  const payload = (await response.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  };
  if (response.status === 401 && canRetry && !path.startsWith("/api/auth/")) {
    const refreshed = await refreshSession();
    if (refreshed) {
      // Drop the explicit token so the retry uses the freshly stored access token.
      // Retry at most once to avoid a loop when the server keeps rejecting us.
      return apiFetch<T>(path, { ...options, token: undefined }, false);
    }
  }
  if (!response.ok) {
    throw new ApiError(
      payload.error?.code ?? "API_ERROR",
      payload.error?.message ?? "Something went wrong. Please try again.",
      response.status
    );
  }
  return payload as T;
}

let refreshInFlight: Promise<boolean> | null = null;

/** Refresh the access token once per burst of 401s. */
async function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const refreshToken = await getRefreshToken();
      if (!refreshToken || !apiConfigured) return false;
      try {
        const response = await fetch(`${BASE_URL}/api/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken }),
        });
        if (!response.ok) {
          await clearTokens();
          return false;
        }
        const data = await response.json();
        const tokens = (data.tokens ?? data) as SessionTokens;
        if (!tokens.accessToken) return false;
        await saveTokens(tokens);
        return true;
      } catch {
        return false;
      }
    })();
    void refreshInFlight.finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/** Rotate the session and return the new access token (used by the realtime socket). */
export async function refreshAccessToken(): Promise<string | null> {
  const refreshed = await refreshSession();
  if (!refreshed) return null;
  return getAccessToken();
}

export async function saveTokens(tokens: SessionTokens) {
  await Promise.all([
    AsyncStorage.setItem(ACCESS_KEY, tokens.accessToken),
    AsyncStorage.setItem(REFRESH_KEY, tokens.refreshToken),
  ]);
}

export async function getAccessToken() {
  return AsyncStorage.getItem(ACCESS_KEY);
}

export async function getRefreshToken() {
  return AsyncStorage.getItem(REFRESH_KEY);
}

export async function clearTokens() {
  await Promise.all([AsyncStorage.removeItem(ACCESS_KEY), AsyncStorage.removeItem(REFRESH_KEY)]);
}

/** Send a user report to the backend so it appears in the admin reports queue. */
export async function submitUserReport(reportedId: string, reason: string, details: string) {
  return apiFetch<{ ok: boolean }>("/api/reports", {
    method: "POST",
    body: { reportedId, reason, details },
  });
}
