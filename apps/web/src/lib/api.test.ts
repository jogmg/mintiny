import { afterEach, describe, expect, it, vi } from 'vitest';

interface Call {
  url: string;
  init: RequestInit;
}

function response(status: number, body: unknown = null) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

let calls: Call[] = [];

/** Install a fetch stub that answers each request from `handler`. */
function stubFetch(handler: (call: Call, index: number) => Response | Promise<Response>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const call = { url: String(url), init };
      calls.push(call);
      return handler(call, calls.length - 1);
    }),
  );
}

function paths(): string[] {
  return calls.map((call) => new URL(call.url).pathname);
}

async function load() {
  vi.resetModules();
  return import('./api');
}

describe('apiFetch auth refresh', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refreshes once and replays the request after a 401', async () => {
    stubFetch((call, index) => {
      const path = new URL(call.url).pathname;
      if (path === '/v1/auth/refresh') return response(200, { accessToken: 'new' });
      if (index === 0) return response(401, { error: { code: 'UNAUTHORIZED' } });
      return response(200, { user: { id: 'user_1' } });
    });

    const { apiFetch } = await load();
    const result = await apiFetch<{ user: { id: string } }>('/v1/auth/me');

    expect(result.user.id).toBe('user_1');
    expect(paths()).toEqual(['/v1/auth/me', '/v1/auth/refresh', '/v1/auth/me']);
  });

  it('shares one refresh request between concurrent 401s', async () => {
    let refreshed = false;
    stubFetch(async (call) => {
      const path = new URL(call.url).pathname;
      if (path === '/v1/auth/refresh') {
        // Yield so both stale requests reach the refresh before it resolves.
        await Promise.resolve();
        refreshed = true;
        return response(200, { accessToken: 'new' });
      }
      return refreshed ? response(200, { ok: true }) : response(401, {});
    });

    const { apiFetch } = await load();
    const results = await Promise.all([
      apiFetch<{ ok: boolean }>('/v1/auth/me'),
      apiFetch<{ ok: boolean }>('/v1/jobs'),
      apiFetch<{ ok: boolean }>('/v1/wallets'),
    ]);

    expect(results.every((entry) => entry.ok)).toBe(true);
    expect(paths().filter((path) => path === '/v1/auth/refresh')).toHaveLength(1);
  });

  it('throws the server error when the refresh fails', async () => {
    stubFetch((call) => {
      const path = new URL(call.url).pathname;
      if (path === '/v1/auth/refresh') return response(401, {});
      return response(401, { error: { code: 'UNAUTHORIZED', message: 'Sign in again' } });
    });

    const { apiFetch } = await load();
    await expect(apiFetch('/v1/auth/me')).rejects.toThrow('Sign in again');

    // The original request and a single refresh attempt; no fruitless replay.
    expect(paths()).toEqual(['/v1/auth/me', '/v1/auth/refresh']);
  });

  it('does not try to refresh the refresh endpoint itself', async () => {
    stubFetch(() => response(401, { error: { message: 'Session expired' } }));

    const { apiFetch } = await load();
    await expect(apiFetch('/v1/auth/refresh', { method: 'POST', body: '{}' })).rejects.toThrow(
      'Session expired',
    );

    expect(paths()).toEqual(['/v1/auth/refresh']);
  });

  it('does not attempt a refresh when the request is not a 401', async () => {
    stubFetch(() => response(500, {}));

    const { apiFetch } = await load();
    await expect(apiFetch('/v1/jobs')).rejects.toThrow('temporarily unavailable');

    expect(paths()).toEqual(['/v1/jobs']);
  });
});

describe('refreshSessionIfStale', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns true without a request when the last rotation is recent', async () => {
    stubFetch(() => response(200, {}));

    const { refreshSession, refreshSessionIfStale } = await load();
    expect(await refreshSession()).toBe(true);
    const afterFirst = paths().length;

    expect(await refreshSessionIfStale(10 * 60_000)).toBe(true);
    expect(paths().length).toBe(afterFirst);
  });

  it('rotates again once the cached rotation is stale', async () => {
    stubFetch(() => response(200, {}));

    const { refreshSessionIfStale } = await load();
    expect(await refreshSessionIfStale(0)).toBe(true);
    expect(paths()).toEqual(['/v1/auth/refresh']);

    expect(await refreshSessionIfStale(0)).toBe(true);
    expect(paths()).toEqual(['/v1/auth/refresh', '/v1/auth/refresh']);
  });

  it('reports failure when the refresh endpoint is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );

    const { refreshSession } = await load();
    expect(await refreshSession()).toBe(false);
  });
});
