import { describe, expect, it, vi } from 'vitest';
import { ScatterAdapter } from './adapter';

const ctx = (payload: unknown) => ({
  getReader: vi.fn(),
  fetch: vi.fn(
    async () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  ),
  now: () => new Date('2026-01-01T00:00:00Z'),
  scatter: { apiUrl: 'https://scatter.art/api' },
});

describe('ScatterAdapter', () => {
  it('resolves a collection slug and normalizes public stages', async () => {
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
