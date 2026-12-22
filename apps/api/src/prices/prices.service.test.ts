import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@mintiny/core';
import { PricesService } from './prices.service';

function env(overrides: Record<string, unknown> = {}) {
  return {
    PRICE_API_URL: 'https://prices.test/api/v3',
    PRICE_CACHE_TTL_SEC: 60,
    PRICE_STALE_TTL_SEC: 86_400,
    PRICE_TIMEOUT_MS: 5_000,
    ...overrides,
  } as never;
}

function redis() {
  const values = new Map<string, string>();
  return {
    values,
    get: vi.fn(async (key: string) => values.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
      return 'OK';
    }),
  } as never;
}

function upstreamPayload() {
  return {
    ethereum: { usd: 1453.51 },
    binancecoin: { usd: 439.58 },
    'avalanche-2': { usd: 5.66 },
    'polygon-ecosystem-token': { usd: 0.055134 },
    'berachain-bera': { usd: 0.060928 },
    'usd-coin': { usd: 0.999722 },
    tether: { usd: 0.999275 },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('PricesService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('fetches CoinGecko rates, maps aliases, and caches the snapshot', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(upstreamPayload()));
    vi.stubGlobal('fetch', fetchMock);
    const cache = redis();
    const service = new PricesService(env(), cache);

    const result = await service.getPrices();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requested = String(fetchMock.mock.calls[0]?.[0]);
    expect(requested).toContain('/simple/price?ids=');
    expect(requested).toContain('ethereum');
    expect(requested).toContain('berachain-bera');
    expect(requested).toContain('vs_currencies=usd');
    expect(result).toMatchObject({
      base: 'USD',
      source: 'coingecko',
      stale: false,
      prices: {
        ETH: { usd: 1453.51 },
        WETH: { usd: 1453.51 },
        BNB: { usd: 439.58 },
        AVAX: { usd: 5.66 },
        POL: { usd: 0.055134 },
        MATIC: { usd: 0.055134 },
        BERA: { usd: 0.060928 },
        USDC: { usd: 0.999722 },
        USDT: { usd: 0.999275 },
      },
    });
    expect(cache.set).toHaveBeenCalledWith('prices:usd:v1', expect.any(String), 'EX', 86_400);
  });

  it('serves a fresh cached snapshot without calling upstream', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const cache = redis();
    await cache.set(
      'prices:usd:v1',
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        prices: { ETH: { usd: 2000 } },
      }),
    );

    const result = await new PricesService(env(), cache).getPrices();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.prices.ETH).toEqual({ usd: 2000 });
    expect(result.stale).toBe(false);
  });

  it('serves the last good snapshot as stale when refresh fails', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    const cache = redis();
    await cache.set(
      'prices:usd:v1',
      JSON.stringify({
        updatedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
        prices: { ETH: { usd: 1800 } },
      }),
    );

    const result = await new PricesService(env(), cache).getPrices();

    expect(result.stale).toBe(true);
    expect(result.prices.ETH).toEqual({ usd: 1800 });
  });

  it('reports dependency unavailable when no snapshot exists', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 429)));
    const service = new PricesService(env(), redis());

    await expect(service.getPrices()).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      httpStatus: 503,
    });
  });

  it('rejects a payload without usable rates', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ ethereum: { usd: 0 } })));
    const service = new PricesService(env(), redis());

    await expect(service.getPrices()).rejects.toBeInstanceOf(AppError);
  });
});
