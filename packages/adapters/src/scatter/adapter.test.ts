import { describe, expect, it, vi } from 'vitest';
import { ScatterAdapter } from './adapter';

const ctx = (payload: unknown, lists: unknown = []) => ({
  getReader: vi.fn(),
  fetch: vi.fn(async (url: string | URL | Request) => {
    const body = String(url).includes('eligible-invite-lists') ? lists : payload;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }),
  now: () => new Date('2026-01-01T00:00:00Z'),
  scatter: { apiUrl: 'https://api.scatter.art/v1' },
});

describe('ScatterAdapter', () => {
  it('resolves a collection slug and builds stages from invite lists', async () => {
    const adapter = new ScatterAdapter();
    const collection = await adapter.resolve(
      { input: 'https://scatter.art/c/test-drop', platform: 'scatter', slug: 'test-drop' },
      ctx({
        name: 'Test Drop',
        contract: '0x0000000000000000000000000000000000000001',
        chain: 'base',
        mint_start: '1767225600',
        mint_end: '1767312000',
        price_wei: '1000000000000000',
      }),
    );

    expect(collection?.platform).toBe('scatter');
    expect(collection?.chain).toBe('base');

    const drop = await adapter.fetchDrop(
      collection!,
      ctx(
        {},
        [
          {
            id: 'public-list',
            name: 'Public',
            token_price: '0.01',
            decimals: 18,
            wallet_limit: 4294967295,
            start_time: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'vip-list',
            name: 'VIP',
            token_price: '0.0075',
            decimals: 18,
            wallet_limit: 2,
            start_time: '2026-01-02T00:00:00.000Z',
          },
        ],
      ),
    );

    expect(drop.stages).toHaveLength(2);
    const [publicStage, vipStage] = drop.stages;
    expect(publicStage?.type).toBe('public');
    expect(publicStage?.priceWei).toBe('10000000000000000');
    expect(publicStage?.maxPerWallet).toBeUndefined();
    expect(vipStage?.type).toBe('allowlist');
    expect(vipStage?.priceWei).toBe('7500000000000000');
    expect(vipStage?.maxPerWallet).toBe(2);
    expect((vipStage?.raw as { id?: string })?.id).toBe('vip-list');
  });

  it('falls back to collection metadata when no invite lists are published', async () => {
    const adapter = new ScatterAdapter();
    const collection = await adapter.resolve(
      { input: 'https://scatter.art/c/test-drop', platform: 'scatter', slug: 'test-drop' },
      ctx({
        name: 'Test Drop',
        contract: '0x0000000000000000000000000000000000000001',
        chain: 'base',
        mint_start: '1767225600',
        mint_end: '1767312000',
        price_wei: '1000000000000000',
      }),
    );

    const drop = await adapter.fetchDrop(collection!, ctx({}));
    expect(drop.stages).toHaveLength(1);
    expect(drop.stages[0]?.priceWei).toBe('1000000000000000');
  });

  it('does not resolve without a contract address', async () => {
    const adapter = new ScatterAdapter();
    expect(
      await adapter.resolve(
        { input: 'https://scatter.art/c/test-drop', platform: 'scatter', slug: 'test-drop' },
        ctx({ name: 'Missing contract' }),
      ),
    ).toBeNull();
  });
});
