const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');

export function apiUrl(path: string): string {
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

export interface ApiError {
  error?: { code?: string; message?: string; requestId?: string };
}

/** Auth calls that must never trigger a refresh-and-retry loop. */
const NO_REFRESH_PATHS = new Set(['/v1/auth/nonce', '/v1/auth/refresh', '/v1/auth/verify']);

let refreshInFlight: Promise<boolean> | null = null;
let lastRefreshAt = 0;

/**
 * Rotate the refresh token and replace the HttpOnly auth cookies.
 *
 * Refresh tokens are single-use, so concurrent callers share one request. Two
 * parallel rotations would look like token reuse on the server and could revoke
 * the whole session family.
 */
export function refreshSession(): Promise<boolean> {
  const pending = refreshInFlight;
  if (pending) return pending;

  const request = (async (): Promise<boolean> => {
    try {
      const response = await fetch(apiUrl('/v1/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (response.ok) lastRefreshAt = Date.now();
      return response.ok;
    } catch {
      return false;
    }
  })();

  refreshInFlight = request;
  void request.then(() => {
    if (refreshInFlight === request) refreshInFlight = null;
  });
  return request;
}

/**
 * Refresh only when the last successful rotation is older than `maxAgeMs`.
 * Used by the background keepalive and the WebSocket reconnect path so a page
 * that is already fresh does not rotate the token on every focus or retry.
 */
export function refreshSessionIfStale(maxAgeMs: number): Promise<boolean> {
  if (Date.now() - lastRefreshAt < maxAgeMs) return Promise.resolve(true);
  return refreshSession();
}

function shouldRefresh(path: string): boolean {
  const target = (path.startsWith('/') ? path : `/${path}`).split('?')[0] ?? '';
  return !NO_REFRESH_PATHS.has(target);
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const send = (): Promise<Response> =>
    fetch(apiUrl(path), {
      credentials: 'include',
      ...init,
      headers,
    });

  let response: Response;
  try {
    response = await send();

    // The access cookie is shorter than the refresh session. Rotate it once and
    // replay the request so a 15-minute token expiry is invisible to the user.
    if (response.status === 401 && shouldRefresh(path) && (await refreshSession())) {
      response = await send();
    }
  } catch {
    throw new Error(
      `Could not reach the API at ${apiUrl(path)}. Check your connection and try again.`,
    );
  }

  const payload = (await response.json().catch(() => null)) as (T & ApiError) | null;

  if (!response.ok) {
    const fallback =
      response.status === 401
        ? 'Authentication is required. Sign in and try again.'
        : response.status === 403
          ? 'This action is not allowed for the current account.'
          : response.status === 404
            ? 'The requested resource was not found.'
            : response.status === 429
              ? 'Too many requests. Wait briefly and try again.'
              : response.status >= 500
                ? `The API is temporarily unavailable (HTTP ${response.status}).`
                : `The request could not be completed (HTTP ${response.status}).`;
    const message = payload?.error?.message ?? fallback;
    const error = new Error(message);
    (error as Error & { code?: string }).code = payload?.error?.code;
    throw error;
  }

  if (!payload) {
    throw new Error(`The API returned an invalid response (HTTP ${response.status}).`);
  }

  return payload as T;
}
