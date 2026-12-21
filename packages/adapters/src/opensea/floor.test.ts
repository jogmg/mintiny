import { describe, expect, it, vi } from 'vitest';
import type { OpenSeaClient, OpenSeaCollectionStatsPayload, OpenSeaListingPayload } from './client';
import { readOpenSeaFloor } from './floor';

const CONTRACT = '0x4fbb1325584e24e199d467b7217dc5944581bac0';
const TARGET = { slug: 'koi-no-yokan', chain: 'base', contract: CONTRACT };

function floorClient(options: {
  stats?: OpenSeaCollectionStatsPayload | null;
  listings?: OpenSeaListingPayload[] | null;
}) {
  return {
    getCollectionStats: vi.fn(async () => options.stats ?? null),
    getBestListings: vi.fn(async () => options.listings ?? null),
  } satisfies Pick<OpenSeaClient, 'getCollectionStats' | 'getBestListings'>;
}

function listing(overrides: Partial<OpenSeaListingPayload> = {}): OpenSeaListingPayload {
  return {
    chain: 'base',
    status: 'ACTIVE',
    asset: { contract: CONTRACT },
    price_per_item: { currency: 'ETH', decimals: 18, value: '420000000000000000' },
    remaining_quantity: 1,
    ...overrides,
  };
}

describe('readOpenSeaFloor', () => {
  it('verifies the cheapest active matching listing against stats', async () => {
    const client = floorClient({
      stats: { total: { floor_price: 0.42, floor_price_symbol: 'eth' } },
      listings: [
        listing({ status: 'INACTIVE' }),
        listing({ chain: 'ethereum' }),
        listing({ asset: { contract: '0x00000000000000000000000000000000000000bb' } }),
        listing({
          price_per_item: { currency: 'eth', decimals: 18, value: '420000000000000000' },
        }),
      ],
    });

    const floor = await readOpenSeaFloor(client, TARGET);

    expect(floor).toEqual({ amount: '0.42', symbol: 'ETH', confidence: 'verified' });
  });

  it('uses the per-item price for multi-quantity listings', async () => {
    const client = floorClient({
      listings: [
        listing({
          remaining_quantity: 5,
          price: { current: { currency: 'ETH', decimals: 18, value: '1000000000000000000' } },
          price_per_item: { currency: 'ETH', decimals: 18, value: '200000000000000000' },
        }),
      ],
    });

    const floor = await readOpenSeaFloor(client, TARGET);

    expect(floor).toMatchObject({ amount: '0.2', symbol: 'ETH', confidence: 'reported' });
  });

  it('falls back to reported stats when the listings request fails', async () => {
    const client = floorClient({
      stats: { total: { floor_price: 1.5, floor_price_symbol: 'ETH' } },
      listings: null,
    });

    const floor = await readOpenSeaFloor(client, TARGET);

    expect(floor).toEqual({ amount: '1.5', symbol: 'ETH', confidence: 'reported' });
  });

  it('returns undefined for an explicit empty listing page even with stale stats', async () => {
    const client = floorClient({
      stats: { total: { floor_price: 1.5, floor_price_symbol: 'ETH' } },
      listings: [],
    });

    await expect(readOpenSeaFloor(client, TARGET)).resolves.toBeUndefined();
  });

  it('treats a zero stats floor with no symbol as unavailable, never zero', async () => {
    const client = floorClient({
      stats: { total: { floor_price: 0, floor_price_symbol: '' } },
      listings: [],
    });

    await expect(readOpenSeaFloor(client, TARGET)).resolves.toBeUndefined();
  });

  it('never returns a zero-priced listing', async () => {
    const client = floorClient({
      listings: [
        listing({
          price_per_item: { currency: 'ETH', decimals: 18, value: '0' },
        }),
      ],
    });

    await expect(readOpenSeaFloor(client, TARGET)).resolves.toBeUndefined();
  });

  it('resolves a token-address currency symbol from stats', async () => {
    const token = '0x00000000000000000000000000000000000000cc';
    const client = floorClient({
      stats: { total: { floor_price: 10.5, floor_price_symbol: 'USDC' } },
      listings: [
        listing({
          price_per_item: { currency: token, decimals: 6, value: '10500000' },
        }),
      ],
    });

    const floor = await readOpenSeaFloor(client, TARGET);

    expect(floor).toEqual({ amount: '10.5', symbol: 'USDC', confidence: 'verified' });
  });

  it('skips lookups when the collection has no slug', async () => {
    const client = floorClient({
      stats: { total: { floor_price: 1, floor_price_symbol: 'ETH' } },
      listings: [listing()],
    });

    await expect(readOpenSeaFloor(client, { ...TARGET, slug: undefined })).resolves.toBeUndefined();
    expect(client.getCollectionStats).not.toHaveBeenCalled();
    expect(client.getBestListings).not.toHaveBeenCalled();
  });
});
