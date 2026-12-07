import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  Drop: { findById: vi.fn() },
  NftCollection: { findById: vi.fn() },
  Stage: { find: vi.fn(), exists: vi.fn() },
  EligibilityCheck: { findOneAndUpdate: vi.fn() },
}));

vi.mock('@mintiny/db', () => mocks);
vi.mock('@mintiny/adapters', () => ({
  fetchAllowlistPayload: vi.fn(),
  fetchScatterEligibleLists: vi.fn(),
  resolveAllowlistWallet: vi.fn(),
  SEADROP_ABI: [],
  SEADROP_STANDARD_ADDRESS: '0x0000000000000000000000000000000000000002',
  ZERO_MERKLE_ROOT: '0x0000000000000000000000000000000000000000000000000000000000000000',
}));
vi.mock('@mintiny/chains', () => ({
  createChainClient: vi.fn(),
  isChainKey: () => true,
}));
vi.mock('../config/env', () => ({ ENV: Symbol('MINTINY_ENV'), env: {} }));

import { EligibilityService } from './eligibility.service';

const stage = (overrides: Record<string, unknown> = {}) => ({
  _id: 'stage_public',
  dropId: 'drop_1',
  index: 0,
  type: 'public',
  label: 'Public',
  priceWei: '1000000000000000',
  currency: { symbol: 'ETH', decimals: 18 },
  maxPerWallet: 5,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

function redis() {
  const values = new Map<string, string>();
  return {
    get: vi.fn(async (key: string) => values.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (key: string) => (values.delete(key) ? 1 : 0)),
  } as never;
}

describe('EligibilityService bulk checks', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.Drop.findById.mockResolvedValue({ _id: 'drop_1', collectionId: 'col_1' });
    mocks.NftCollection.findById.mockResolvedValue({
      _id: 'col_1',
      chain: 'base',
      contract: '0x0000000000000000000000000000000000000001',
      platform: 'generic',
    });
    mocks.Stage.find.mockReturnValue({ sort: vi.fn().mockResolvedValue([stage()]) });
    mocks.Stage.exists.mockResolvedValue(null);
    mocks.EligibilityCheck.findOneAndUpdate.mockResolvedValue(null);
  });

  it('returns public eligibility for a signed-in wallet', async () => {
    const service = new EligibilityService({} as never, redis(), {
      resolveStage: vi.fn(),
    } as never);

    const result = await service.check(
      'drop_1',
      undefined,
      [],
      '0x1111111111111111111111111111111111111111',
    );

    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({
      result: 'eligible',
      maxMintable: 5,
      publicFallback: true,
      confidence: 'on-chain',
    });
  });

  it('checks 20 distinct wallets and emits progress for every result', async () => {
    const service = new EligibilityService({} as never, redis(), {
      resolveStage: vi.fn(),
    } as never);
    const wallets = Array.from(
      { length: 20 },
      (_, index) => `0x${(index + 1).toString(16).padStart(40, '0')}` as `0x${string}`,
    );
    const progress: unknown[] = [];

    const result = await service.check('drop_1', undefined, wallets, undefined, (item) => {
      progress.push(item);
    });

    expect(result.wallets).toBe(20);
    expect(result.results).toHaveLength(20);
    expect(progress).toHaveLength(20);
    expect(progress.at(-1)).toMatchObject({ index: 20, total: 20 });
  });

  it('deduplicates repeated wallet addresses', async () => {
    const service = new EligibilityService({} as never, redis(), {
      resolveStage: vi.fn(),
    } as never);
    const wallet = '0x1111111111111111111111111111111111111111' as const;

    const result = await service.check('drop_1', undefined, [
      wallet,
      wallet.toUpperCase() as `0x${string}`,
    ]);

    expect(result.wallets).toBe(1);
    expect(result.results).toHaveLength(1);
  });
});
