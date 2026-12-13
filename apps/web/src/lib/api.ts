const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');

export function apiUrl(path: string): string {
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

export interface ApiError {
  error?: { code?: string; message?: string; requestId?: string };
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      credentials: 'include',
      ...init,
      headers,
    });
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
