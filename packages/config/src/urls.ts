/** URL helpers. Every absolute URL in Mintiny is derived from configuration, never hardcoded. */

export function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function joinUrl(base: string, ...segments: string[]): string {
  const root = trimTrailingSlash(base);
  const tail = segments
    .map((segment) => segment.replace(/^\/+|\/+$/g, ''))
    .filter((segment) => segment.length > 0)
    .join('/');
  return tail ? `${root}/${tail}` : root;
}

export function apiBaseUrl(env: { API_URL: string }): string {
  return trimTrailingSlash(env.API_URL);
}

export function apiV1Url(env: { API_URL: string }): string {
  return joinUrl(env.API_URL, 'v1');
}

export function deriveWsUrl(origin: string, path = '/ws'): string {
  const url = new URL(origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = path.startsWith('/') ? path : `/${path}`;
  url.search = '';
  url.hash = '';
  return trimTrailingSlash(url.toString());
}

export function hostFromOrigin(origin: string): string {
  return new URL(origin).host;
}

export function originOf(env: { PUBLIC_ORIGIN: string }): string {
  return trimTrailingSlash(env.PUBLIC_ORIGIN);
}
