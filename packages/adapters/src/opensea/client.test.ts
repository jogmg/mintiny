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

  it('normalizes OpenSea chain names and IDs', () => {
    expect(normalizeOpenSeaChain('matic')).toBe('polygon');
    expect(normalizeOpenSeaChain('berachain')).toBe('bera');
    expect(normalizeOpenSeaChain('8453')).toBe('base');
    expect(normalizeOpenSeaChain(undefined)).toBeUndefined();
  });
});
