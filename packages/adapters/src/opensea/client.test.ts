import { describe, expect, it, vi } from 'vitest';
import { OpenSeaClient, normalizeOpenSeaChain } from './client';
import type { CacheStore } from '../types';

const CONTRACT = '0x0000000000000000000000000000000000000001';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html' },
  });
}

describe('OpenSeaClient', () => {
  it('fetches collection metadata from the REST v2 API', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        collection: 'toadlings',
        name: 'Toadlings',
        description: 'Tiny toads',
        image_url: 'https://img/1.png',
        safelist_status: 'verified',
        owner: '0x00000000000000000000000000000000000000aa',
        total_supply: 4210,
        contracts: [{ address: CONTRACT, chain: 'base' }],
        project_url: 'https://toadlings.xyz',
        twitter_username: 'toadlings',
      }),
    );

    const client = new OpenSeaClient({
      apiUrl: 'https://api.opensea.io/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const lookup = await client.getCollectionBySlug('toadlings');

    expect(lookup?.source).toBe('api');
    expect(lookup?.payload.name).toBe('Toadlings');
    expect(lookup?.payload.contracts?.[0]).toEqual({ address: CONTRACT, chain: 'base' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/collections/toadlings');
  });

  it('skips stats and listing requests when no API key is configured', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}));
    const client = new OpenSeaClient({
      apiUrl: 'https://api.opensea.io/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
    });

    await expect(client.getCollectionStats('toadlings')).resolves.toBeNull();
    await expect(client.getBestListings('toadlings')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches collection stats and best listings with the API key', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/stats')) {
        return jsonResponse({ total: { floor_price: 0.42, floor_price_symbol: 'ETH' } });
      }
      return jsonResponse({
        listings: [
          {
            chain: 'base',
            status: 'ACTIVE',
            asset: { contract: CONTRACT },
            price_per_item: { currency: 'ETH', decimals: 18, value: '420000000000000000' },
          },
        ],
      });
    });
    const client = new OpenSeaClient({
      apiUrl: 'https://api.opensea.io/api/v2',
      apiKey: 'test-key',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const stats = await client.getCollectionStats('toadlings');
    const listings = await client.getBestListings('toadlings');

    expect(stats?.total?.floor_price).toBe(0.42);
    expect(listings?.[0]?.price_per_item?.value).toBe('420000000000000000');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/collections/toadlings/stats');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      '/listings/collection/toadlings/best?limit=20',
    );
    for (const call of fetchMock.mock.calls) {
      const init = call[1] as RequestInit;
      expect((init.headers as Record<string, string>)['x-api-key']).toBe('test-key');
    }
  });

  it('queries by chain and contract', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        collection: 'toadlings',
        name: 'Toadlings',
        contracts: [{ address: CONTRACT, chain: 'base' }],
      }),
    );

    const client = new OpenSeaClient({
      apiUrl: 'https://api.opensea.io/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const lookup = await client.getCollectionByContract('base', CONTRACT);

    expect(lookup?.payload.name).toBe('Toadlings');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(`/chain/base/contract/${CONTRACT}`);
  });

  it('falls back to HTML metadata when the API is unavailable', async () => {
    let call = 0;
    const fetchMock = vi.fn(async () => {
      call += 1;
      if (call === 1) return jsonResponse({ error: 'not found' }, 404);
      return htmlResponse(`
        <html>
          <head>
            <meta property="og:title" content="Toadlings &amp; Friends" />
            <meta property="og:description" content="A tiny collection" />
            <meta property="og:image" content="https://img/cover.png" />
            <title>Toadlings</title>
          </head>
          <body>
            <script>{"contractAddress":"${CONTRACT}","chain":"base"}</script>
          </body>
        </html>
      `);
    });

    const client = new OpenSeaClient({
      apiUrl: 'https://api.opensea.io/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const lookup = await client.resolveUrl('https://opensea.io/collection/toadlings');

    expect(lookup?.source).toBe('html');
    expect(lookup?.payload.name).toBe('Toadlings & Friends');
    expect(lookup?.payload.description).toBe('A tiny collection');
    expect(lookup?.payload.contracts?.[0]).toEqual({ address: CONTRACT, chain: 'base' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the cache before making another request', async () => {
    const store = new Map<string, unknown>();
    const cache: CacheStore = {
      get: <T>(key: string) => store.get(key) as T | undefined,
      set: <T>(key: string, value: T) => {
        store.set(key, value);
      },
    };

    const fetchMock = vi.fn(async () =>
      jsonResponse({
        collection: 'toadlings',
        name: 'Toadlings',
        contracts: [{ address: CONTRACT, chain: 'base' }],
      }),
    );

    const client = new OpenSeaClient({
      apiUrl: 'https://api.opensea.io/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      cache,
    });

    await client.getCollectionBySlug('toadlings');
    await client.getCollectionBySlug('toadlings');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches an OS2 drop timeline by slug with the API key', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        collection_slug: 'koi-no-yokan',
        chain: 'ethereum',
        contract_address: CONTRACT,
        stages: [
          {
            uuid: 'stage-1',
            stage_type: 'public_sale',
            label: 'Public',
            price: '69000000000000000',
            start_time: '2027-09-15T16:30:00Z',
            end_time: '2027-09-15T16:35:00Z',
          },
        ],
      }),
    );

    const client = new OpenSeaClient({
      apiUrl: 'https://api.opensea.io/api/v2',
      apiKey: 'test-key',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const drop = await client.getDropBySlug('koi-no-yokan');

    expect(drop?.collection_slug).toBe('koi-no-yokan');
    expect(drop?.stages?.[0]?.stage_type).toBe('public_sale');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/drops/koi-no-yokan');
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('test-key');
  });

  it('returns null for a rejected or missing drop so callers can fall back', async () => {
    for (const status of [401, 404]) {
      const fetchMock = vi.fn(async () => jsonResponse({ error: 'nope' }, status));
      const client = new OpenSeaClient({
        apiUrl: 'https://api.opensea.io/api/v2',
        apiKey: 'bad-key',
        fetch: fetchMock as unknown as typeof fetch,
      });

      await expect(client.getDropBySlug('unknown')).resolves.toBeNull();
    }
  });

  it('caches a drop timeline by slug', async () => {
    const store = new Map<string, unknown>();
    const cache: CacheStore = {
      get: <T>(key: string) => store.get(key) as T | undefined,
      set: <T>(key: string, value: T) => {
        store.set(key, value);
      },
    };
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        collection_slug: 'koi-no-yokan',
        stages: [{ stage_type: 'public_sale', label: 'Public' }],
      }),
    );

    const client = new OpenSeaClient({
      apiUrl: 'https://api.opensea.io/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      cache,
    });

    await client.getDropBySlug('koi-no-yokan');
    await client.getDropBySlug('koi-no-yokan');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('normalizes OpenSea chain names and IDs', () => {
    expect(normalizeOpenSeaChain('matic')).toBe('polygon');
    expect(normalizeOpenSeaChain('berachain')).toBe('bera');
    expect(normalizeOpenSeaChain('8453')).toBe('base');
    expect(normalizeOpenSeaChain('robinhood')).toBe('robinhood');
    expect(normalizeOpenSeaChain('robinhood-chain')).toBe('robinhood');
    expect(normalizeOpenSeaChain('4663')).toBe('robinhood');
    expect(normalizeOpenSeaChain('arc')).toBe('arc');
    expect(normalizeOpenSeaChain('arc-mainnet')).toBe('arc');
    expect(normalizeOpenSeaChain('5042')).toBe('arc');
    expect(normalizeOpenSeaChain(undefined)).toBeUndefined();
  });
});
