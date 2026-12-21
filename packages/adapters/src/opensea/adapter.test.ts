import { describe, expect, it, vi } from 'vitest';
import type {
  AdapterContext,
  ChainReader,
  MintAdapter,
  NormalizedDrop,
  ResolvedCollection,
} from '../types';
import type { OpenSeaClient, OpenSeaDropPayload } from './client';
import { OpenSeaAdapter } from './adapter';

const CONTRACT = '0x4fbb1325584e24e199d467b7217dc5944581bac0';
const OTHER = '0x00000000000000000000000000000000000000bb';

const collection: ResolvedCollection = {
  chain: 'ethereum',
  contract: CONTRACT,
  platform: 'opensea',
  slug: 'koi-no-yokan',
  name: 'Koi No Yokan',
  verified: true,
  socials: {},
  capability: 'best-effort',
};

const dropPayload: OpenSeaDropPayload = {
  collection_slug: 'koi-no-yokan',
  chain: 'ethereum',
  contract_address: CONTRACT,
  max_supply: '169',
  stages: [
    {
      stage_type: 'public_sale',
      label: 'Public',
      price: '69000000000000000',
      price_currency_address: '0x0000000000000000000000000000000000000000',
      start_time: '2027-09-15T16:30:00Z',
      end_time: '2027-09-15T16:35:00Z',
      max_per_wallet: '10',
    },
  ],
};

const seadropDrop: NormalizedDrop = {
  platform: 'seadrop',
  capability: 'verified',
  stages: [
    {
      index: 0,
      type: 'public',
      label: 'Public',
      priceWei: '1',
      currency: { symbol: 'ETH', decimals: 18 },
    },
  ],
};

const genericDrop: NormalizedDrop = {
  platform: 'generic',
  capability: 'experimental',
  stages: [
    {
      index: 0,
      type: 'unknown',
      label: 'Mint',
      priceWei: '2',
      currency: { symbol: 'ETH', decimals: 18 },
    },
  ],
};

function context(): AdapterContext {
  return {
    getReader: () => {
      throw new Error('no reader in this test');
    },
    fetch: (() => Promise.reject(new Error('no fetch in this test'))) as unknown as typeof fetch,
    now: () => new Date(),
    opensea: { apiUrl: 'https://api.opensea.io/api/v2', apiKey: 'test-key' },
    logger: { warn: vi.fn(), debug: vi.fn() },
  };
}

function fakeSeadrop(
  resolveResult: ResolvedCollection | null = { ...collection, platform: 'seadrop' },
) {
  return {
    platform: 'seadrop' as const,
    capability: 'verified' as const,
    supports: () => true,
    resolve: vi.fn(async () => resolveResult),
    fetchDrop: vi.fn(async () => seadropDrop),
  } as unknown as MintAdapter;
}

function fakeGeneric(
  resolveResult: ResolvedCollection | null = { ...collection, platform: 'generic' },
) {
  return {
    platform: 'generic' as const,
    capability: 'experimental' as const,
    supports: () => true,
    resolve: vi.fn(async () => resolveResult),
    fetchDrop: vi.fn(async () => genericDrop),
  } as unknown as MintAdapter;
}

function supplyContext(overrides: {
  maxSupply?: bigint;
  mintStats?: readonly unknown[];
}): AdapterContext {
  const reader: ChainReader = {
    async readContract({ functionName }) {
      switch (functionName) {
        case 'totalSupply':
          return 5n;
        case 'maxSupply':
          if (overrides.maxSupply === undefined) throw new Error('missing maxSupply');
          return overrides.maxSupply;
        case 'getMintStats':
          if (overrides.mintStats === undefined) throw new Error('not a SeaDrop collection');
          return overrides.mintStats;
        default:
          throw new Error(`unexpected call ${functionName}`);
      }
    },
    async call() {
      return { data: '0x' };
    },
    async getCode() {
      return '0x6000';
    },
    async getBlockTimestamp() {
      return 1_000;
    },
  };

  return {
    getReader: () => reader,
    fetch: (() => Promise.reject(new Error('no fetch in this test'))) as unknown as typeof fetch,
    now: () => new Date(),
    opensea: { apiUrl: 'https://api.opensea.io/api/v2', apiKey: 'test-key' },
  };
}

function lookupClient(payload: {
  name: string;
  total_supply?: number;
  contracts: { address: string; chain: string }[];
}) {
  return {
    getCollectionBySlug: vi.fn(async () => ({
      source: 'api' as const,
      payload: { collection: 'koi-no-yokan', ...payload },
    })),
  } as unknown as OpenSeaClient;
}

describe('OpenSeaAdapter.resolve', () => {
  it('enriches the collection with on-chain max supply', async () => {
    const client = lookupClient({
      name: 'Koi No Yokan',
      total_supply: 5,
      contracts: [{ address: CONTRACT, chain: 'base' }],
    });

    const resolved = await new OpenSeaAdapter(client, fakeSeadrop(), fakeGeneric()).resolve(
      { platform: 'opensea', slug: 'koi-no-yokan' },
      supplyContext({ maxSupply: 169n }),
    );

    expect(resolved).toMatchObject({
      chain: 'base',
      contract: CONTRACT,
      platform: 'opensea',
      slug: 'koi-no-yokan',
      maxSupply: '169',
      totalSupply: '5',
    });
  });

  it('falls back to SeaDrop mint stats when no generic maxSupply getter exists', async () => {
    const client = lookupClient({
      name: 'Koi No Yokan',
      contracts: [{ address: CONTRACT, chain: 'base' }],
    });

    const resolved = await new OpenSeaAdapter(client, fakeSeadrop(), fakeGeneric()).resolve(
      { platform: 'opensea', slug: 'koi-no-yokan' },
      supplyContext({ mintStats: [0n, 7n, 169n] }),
    );

    expect(resolved).toMatchObject({ maxSupply: '169', totalSupply: '7' });
  });

  it('still resolves when on-chain supply reads fail', async () => {
    const client = lookupClient({
      name: 'Koi No Yokan',
      total_supply: 5,
      contracts: [{ address: CONTRACT, chain: 'base' }],
    });

    const resolved = await new OpenSeaAdapter(client, fakeSeadrop(), fakeGeneric()).resolve(
      { platform: 'opensea', slug: 'koi-no-yokan' },
      supplyContext({}),
    );

    expect(resolved).toMatchObject({
      slug: 'koi-no-yokan',
      totalSupply: '5',
    });
    expect(resolved?.maxSupply).toBeUndefined();
  });
});

describe('OpenSeaAdapter.buildMint', () => {
  it('delegates NFT community allowlists to the SeaDrop signed stage', async () => {
    const signedDrop: NormalizedDrop = {
      platform: 'seadrop',
      capability: 'verified',
      stages: [
        {
          index: 0,
          type: 'signed',
          label: 'Signed',
          priceWei: '0',
          currency: { symbol: 'ETH', decimals: 18 },
        },
        {
          index: 1,
          type: 'public',
          label: 'Public',
          priceWei: '0',
          currency: { symbol: 'ETH', decimals: 18 },
        },
      ],
    };
    const prepared = { chainId: 1, to: CONTRACT, data: '0x1234', value: 0n };
    const seadrop = {
      platform: 'seadrop' as const,
      capability: 'verified' as const,
      supports: () => true,
      resolve: vi.fn(async () => ({ ...collection, platform: 'seadrop' as const })),
      fetchDrop: vi.fn(async () => signedDrop),
      buildMint: vi.fn(async (args: unknown) => {
        const mintArgs = args as { stage: { type: string } };
        expect(mintArgs.stage.type).toBe('signed');
        return prepared;
      }),
    } as unknown as MintAdapter;

    const result = await new OpenSeaAdapter(
      { getDropBySlug: vi.fn() } as unknown as OpenSeaClient,
      seadrop,
      fakeGeneric(),
    ).buildMint({
      collection,
      drop: { platform: 'opensea', capability: 'best-effort', stages: [] },
      stage: {
        index: 0,
        type: 'allowlist',
        label: 'NFT community',
        priceWei: '0',
        currency: { symbol: 'ETH', decimals: 18 },
      },
      wallet: CONTRACT,
      quantity: 1,
      ctx: context(),
    });

    expect(result).toBe(prepared);
  });
});

describe('OpenSeaAdapter.fetchDrop', () => {
  it('prefers the OS2 drop timeline over on-chain probes', async () => {
    const client = {
      getDropBySlug: vi.fn(async () => dropPayload),
    } as unknown as OpenSeaClient;
    const seadrop = fakeSeadrop();
    const generic = fakeGeneric();

    const drop = await new OpenSeaAdapter(client, seadrop, generic).fetchDrop(
      collection,
      context(),
    );

    expect(drop.platform).toBe('opensea');
    expect(drop.platformRef).toBe('koi-no-yokan');
    expect(drop.stages).toHaveLength(1);
    expect(drop.stages[0]).toMatchObject({
      type: 'public',
      priceWei: '69000000000000000',
      maxPerWallet: 10,
    });
    expect(seadrop.resolve).not.toHaveBeenCalled();
    expect(generic.resolve).not.toHaveBeenCalled();
  });

  it('falls back to SeaDrop when the drop API returns 404 or 401', async () => {
    const client = {
      getDropBySlug: vi.fn(async () => null),
    } as unknown as OpenSeaClient;
    const seadrop = fakeSeadrop();
    const generic = fakeGeneric();

    const drop = await new OpenSeaAdapter(client, seadrop, generic).fetchDrop(
      collection,
      context(),
    );

    expect(drop.platform).toBe('seadrop');
    expect(seadrop.resolve).toHaveBeenCalledTimes(1);
    expect(generic.resolve).not.toHaveBeenCalled();
  });

  it('falls back when the drop has no stages', async () => {
    const client = {
      getDropBySlug: vi.fn(async () => ({ ...dropPayload, stages: [] })),
    } as unknown as OpenSeaClient;
    const seadrop = fakeSeadrop();

    const drop = await new OpenSeaAdapter(client, seadrop, fakeGeneric()).fetchDrop(
      collection,
      context(),
    );

    expect(drop.platform).toBe('seadrop');
    expect(seadrop.resolve).toHaveBeenCalledTimes(1);
  });

  it('falls back when the drop contract does not match the resolved collection', async () => {
    const client = {
      getDropBySlug: vi.fn(async () => ({ ...dropPayload, contract_address: OTHER })),
    } as unknown as OpenSeaClient;
    const seadrop = fakeSeadrop();

    const drop = await new OpenSeaAdapter(client, seadrop, fakeGeneric()).fetchDrop(
      collection,
      context(),
    );

    expect(drop.platform).toBe('seadrop');
    expect(seadrop.resolve).toHaveBeenCalledTimes(1);
  });

  it('uses the generic adapter when SeaDrop cannot resolve the contract', async () => {
    const client = {
      getDropBySlug: vi.fn(async () => null),
    } as unknown as OpenSeaClient;
    const seadrop = fakeSeadrop(null);
    const generic = fakeGeneric();

    const drop = await new OpenSeaAdapter(client, seadrop, generic).fetchDrop(
      collection,
      context(),
    );

    expect(drop.platform).toBe('generic');
    expect(drop.capability).toBe('experimental');
    expect(generic.resolve).toHaveBeenCalledTimes(1);
  });

  it('skips the drop API entirely when the collection has no slug', async () => {
    const client = {
      getDropBySlug: vi.fn(),
    } as unknown as OpenSeaClient;
    const seadrop = fakeSeadrop();

    await new OpenSeaAdapter(client, seadrop, fakeGeneric()).fetchDrop(
      { ...collection, slug: undefined },
      context(),
    );

    expect(client.getDropBySlug).not.toHaveBeenCalled();
    expect(seadrop.resolve).toHaveBeenCalledTimes(1);
  });
});
