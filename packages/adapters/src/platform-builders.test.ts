import { describe, expect, it, vi } from 'vitest';
import { ScatterAdapter } from './scatter/adapter';
import { ZoraAdapter } from './zora/adapter';
import type { AdapterContext, NormalizedDrop, ResolvedCollection } from './types';

const WALLET = '0x0000000000000000000000000000000000000001' as const;
const CONTRACT = '0x0000000000000000000000000000000000000002' as const;

function collection(platform: ResolvedCollection['platform']): ResolvedCollection {
  return {
    chain: 'base',
    contract: CONTRACT,
    platform,
    name: 'Test',
    verified: false,
    socials: {},
    capability: 'best-effort',
    ...(platform === 'zora' ? { raw: { tokenId: '7' } } : {}),
  };
}

function drop(platform: NormalizedDrop['platform']): NormalizedDrop {
  return {
    platform,
    capability: 'best-effort',
    stages: [
      {
        index: 0,
        type: 'public',
        label: 'Public',
        priceWei: '1000000000000000',
        currency: { symbol: 'ETH', decimals: 18 },
      },
    ],
  };
}

const ctx: AdapterContext = {
  getReader: () => ({
    readContract: vi.fn(async () => undefined),
    call: vi.fn(async () => ({ data: '0x' as const })),
    getBlockTimestamp: vi.fn(async () => 0),
  }),
  fetch: vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
  now: () => new Date('2026-12-08T00:00:00Z'),
};

describe('platform mint builders', () => {
  it('uses an exact Scatter server-provided transaction payload', async () => {
    const adapter = new ScatterAdapter();
    const prepared = await adapter.buildMint({
      collection: collection('scatter'),
      drop: {
        ...drop('scatter'),
        raw: { transaction: { to: CONTRACT, data: '0x1234', value: '2500000000000000' } },
      },
      stage: drop('scatter').stages[0]!,
      wallet: WALLET,
      quantity: 2,
      ctx,
    });

    expect(prepared).toMatchObject({
      chainId: 8453,
      to: CONTRACT,
      data: '0x1234',
      value: 2500000000000000n,
    });
  });

  it('builds Zora 1155 fixed-price calldata with exact token and quantity', async () => {
    const adapter = new ZoraAdapter();
    const zoraDrop = drop('zora');
    const prepared = await adapter.buildMint({
      collection: collection('zora'),
      drop: zoraDrop,
      stage: zoraDrop.stages[0]!,
      wallet: WALLET,
      quantity: 3,
      ctx,
    });

    expect(prepared).toMatchObject({
      chainId: 8453,
      to: CONTRACT,
      value: 3333000000000000n,
      description: 'zora collect #7 × 3',
    });
    expect(prepared.data).toMatch(/^0x/);
  });

  it('rejects Zora builds without a token ID', async () => {
    const adapter = new ZoraAdapter();
    const zoraDrop = drop('zora');
    await expect(
      adapter.buildMint({
        collection: { ...collection('zora'), raw: {} },
        drop: zoraDrop,
        stage: zoraDrop.stages[0]!,
        wallet: WALLET,
        quantity: 1,
        ctx,
      }),
    ).rejects.toThrow('A Zora token ID is required');
  });
});
