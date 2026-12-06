import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NormalizedDrop, ResolvedCollection } from '@mintiny/adapters';
import type { Env } from '@mintiny/config';
import type { DropDoc, NftCollectionDoc, StageDoc } from '@mintiny/db';
import type IORedis from 'ioredis';
import type { CollectionResponse } from './collections.service';

const mocks = vi.hoisted(() => ({
  registry: {
    resolve: vi.fn(),
  },
  models: {
    NftCollection: {
      findOneAndUpdate: vi.fn(),
      findOne: vi.fn(),
    },
    Drop: {
      findOneAndUpdate: vi.fn(),
      findOne: vi.fn(),
    },
    Stage: {
      deleteMany: vi.fn(),
      insertMany: vi.fn(),
      find: vi.fn(),
    },
  },
}));

vi.mock('@mintiny/adapters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mintiny/adapters')>();
  return { ...actual, createDefaultRegistry: () => mocks.registry };
});

vi.mock('@mintiny/db', () => mocks.models);

vi.mock('../config/env', () => ({
  ENV: Symbol('MINTINY_ENV'),
  env: {},
}));

import { CollectionsService } from './collections.service';

const CONTRACT = '0x0000000000000000000000000000000000000001';

const env = {
  OPENSEA_API_URL: 'https://api.opensea.io/api/v2',
  FEATURE_OPENSEA_ADAPTER: true,
  FEATURE_SCATTER_ADAPTER: true,
  RPC_TIMEOUT_MS: 15_000,
} as unknown as Env;

const redis = {
  get: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
} as unknown as IORedis;

const adapter = {
  platform: 'seadrop' as const,
  capability: 'verified' as const,
  supports: () => true,
  resolve: vi.fn(),
  fetchDrop: vi.fn(),
};

function resolvedCollection(): ResolvedCollection {
  return {
    chain: 'base',
    contract: CONTRACT,
    platform: 'seadrop',
    name: 'Toadlings',
    description: 'Tiny toads',
    verified: false,
    maxSupply: '100',
    totalSupply: '1',
    socials: { website: 'https://toadlings.xyz' },
    deployer: '0x00000000000000000000000000000000000000aa',
    capability: 'best-effort',
  };
}

function resolvedDrop(): NormalizedDrop {
  const now = Date.now();
  return {
    platform: 'seadrop',
    platformRef: CONTRACT,
    capability: 'best-effort',
    stages: [
      {
        index: 0,
        type: 'public',
        label: 'Public',
        startTime: new Date(now - 60 * 60 * 1_000),
        endTime: new Date(now + 60 * 60 * 1_000),
        priceWei: '1000000000000000',
        currency: { symbol: 'ETH', decimals: 18 },
        maxPerWallet: 2,
        supply: '100',
      },
    ],
  };
}

function collectionDoc(collection: ResolvedCollection): NftCollectionDoc {
  return {
    _id: 'col_1',
    ...collection,
    socials: collection.socials,
    fetchedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function dropDoc(drop: NormalizedDrop): DropDoc {
  return {
    _id: 'drop_1',
    collectionId: 'col_1',
    platform: drop.platform,
    ...(drop.platformRef ? { platformRef: drop.platformRef } : {}),
    capability: drop.capability,
    fetchedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function stageDocs(drop: NormalizedDrop): StageDoc[] {
  return drop.stages.map((stage, index) => ({
    _id: `stage_${index}`,
    dropId: 'drop_1',
    index: stage.index,
    type: stage.type,
    label: stage.label,
    ...(stage.startTime ? { startTime: stage.startTime } : {}),
    ...(stage.endTime ? { endTime: stage.endTime } : {}),
    priceWei: stage.priceWei,
    currency: stage.currency,
    ...(stage.maxPerWallet !== undefined ? { maxPerWallet: stage.maxPerWallet } : {}),
    ...(stage.supply ? { supply: stage.supply } : {}),
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
}

function cachedResponse(): CollectionResponse {
  const collection = resolvedCollection();
  const drop = resolvedDrop();

  return {
    input: `${CONTRACT} on base`,
    quantity: 1,
    collection: {
      ...collection,
      id: 'col_1',
      socials: collection.socials,
    },
    drop: {
      id: 'drop_1',
      platform: drop.platform,
      capability: drop.capability,
      stages: [],
    },
    capability: drop.capability,
    degraded: true,
    cached: false,
  };
}

function wirePersistence(): void {
  const collection = resolvedCollection();
  const drop = resolvedDrop();

  mocks.models.NftCollection.findOneAndUpdate.mockResolvedValue(collectionDoc(collection));
  mocks.models.Drop.findOneAndUpdate.mockResolvedValue(dropDoc(drop));
  mocks.models.Stage.deleteMany.mockResolvedValue({ deletedCount: 0 });
  mocks.models.Stage.insertMany.mockImplementation(async (docs: unknown[]) =>
    stageDocs(drop).slice(0, docs.length),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  (redis.get as ReturnType<typeof vi.fn>).mockResolvedValue(null);
  (redis.set as ReturnType<typeof vi.fn>).mockResolvedValue('OK');
  (redis.del as ReturnType<typeof vi.fn>).mockResolvedValue(1);
  wirePersistence();
});

function service(): CollectionsService {
  return new CollectionsService(env, redis);
}

describe('CollectionsService', () => {
  it('persists a resolved collection, drop, and stages', async () => {
    const collection = resolvedCollection();
    const drop = resolvedDrop();
    mocks.registry.resolve.mockResolvedValue({ collection, drop, adapter });

    const result = await service().resolve({ input: `${CONTRACT} on base` });

    expect(result.collection).toMatchObject({
      id: 'col_1',
      chain: 'base',
      contract: CONTRACT,
      name: 'Toadlings',
      platform: 'seadrop',
      capability: 'best-effort',
    });
    expect(result.drop).toMatchObject({
      id: 'drop_1',
      platform: 'seadrop',
      capability: 'best-effort',
    });
    expect(result.drop.stages).toHaveLength(1);
    expect(result.drop.stages[0]).toMatchObject({
      id: 'stage_0',
      type: 'public',
      priceWei: '1000000000000000',
      maxPerWallet: 2,
      status: 'live',
    });
    expect(result.degraded).toBe(true);
    expect(result.cached).toBe(false);

    expect(mocks.models.NftCollection.findOneAndUpdate).toHaveBeenCalledWith(
      { chain: 'base', contract: CONTRACT },
      expect.objectContaining({ $set: expect.objectContaining({ name: 'Toadlings' }) }),
      expect.objectContaining({ upsert: true, new: true }),
    );
    expect(mocks.models.Drop.findOneAndUpdate).toHaveBeenCalledWith(
      { collectionId: 'col_1' },
      expect.objectContaining({ $set: expect.objectContaining({ capability: 'best-effort' }) }),
      expect.objectContaining({ upsert: true, new: true }),
    );
    expect(mocks.models.Stage.deleteMany).toHaveBeenCalledWith({ dropId: 'drop_1' });
    expect(mocks.models.Stage.insertMany).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalled();
  });

  it('returns a cached response without calling the registry', async () => {
    (redis.get as ReturnType<typeof vi.fn>).mockResolvedValue(JSON.stringify(cachedResponse()));

    const result = await service().resolve({ input: `${CONTRACT} on base` });

    expect(result.cached).toBe(true);
    expect(result.collection.name).toBe('Toadlings');
    expect(mocks.registry.resolve).not.toHaveBeenCalled();
  });

  it('bypasses the cache when refresh is requested', async () => {
    const collection = resolvedCollection();
    const drop = resolvedDrop();
    mocks.registry.resolve.mockResolvedValue({ collection, drop, adapter });

    await service().resolve({ input: `${CONTRACT} on base`, refresh: true });

    expect(redis.get).not.toHaveBeenCalled();
    expect(mocks.registry.resolve).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalled();
  });

  it('rejects an unknown target without a hint', async () => {
    mocks.registry.resolve.mockResolvedValue(null);

    await expect(service().resolve({ input: 'https://scatter.art/c/foo' })).rejects.toMatchObject({
      code: 'UNSUPPORTED_PLATFORM',
    });
  });

  it('reads a collection from MongoDB when the cache is empty', async () => {
    const collection = resolvedCollection();
    const drop = resolvedDrop();
    mocks.models.NftCollection.findOne.mockResolvedValue(collectionDoc(collection));
    mocks.models.Drop.findOne.mockResolvedValue(dropDoc(drop));
    mocks.models.Stage.find.mockReturnValue({
      sort: vi.fn().mockResolvedValue(stageDocs(drop)),
    });

    const result = await service().getCollection('base', CONTRACT);

    expect(result.collection.name).toBe('Toadlings');
    expect(result.drop.stages).toHaveLength(1);
    expect(result.cached).toBe(true);
  });

  it('returns NOT_FOUND when the collection is not cached', async () => {
    mocks.models.NftCollection.findOne.mockResolvedValue(null);

    await expect(service().getCollection('base', CONTRACT)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('rejects unsupported chains', async () => {
    await expect(service().getCollection('solana', CONTRACT)).rejects.toMatchObject({
      code: 'UNSUPPORTED_PLATFORM',
    });
  });

  it('uses a short-lived memory cache on repeated resolution', async () => {
    (redis.get as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(JSON.stringify(cachedResponse()))
      .mockResolvedValueOnce(JSON.stringify(cachedResponse()));

    const instance = service();
    const first = await instance.resolve({ input: `${CONTRACT} on base` });
    const second = await instance.resolve({ input: `${CONTRACT} on base` });

    expect(first.cached).toBe(true);
    expect(second.cached).toBe(true);
    expect(redis.get).toHaveBeenCalledTimes(1);
    expect(mocks.registry.resolve).not.toHaveBeenCalled();
  });
});
