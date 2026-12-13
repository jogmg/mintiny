import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@mintiny/core';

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

const USER = 'user_1';
const WALLET = '0x1111111111111111111111111111111111111111' as const;
const OTHER_WALLET = '0x2222222222222222222222222222222222222222' as const;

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

    const result = await service.check('drop_1', undefined, [WALLET], USER);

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

  it('reports OpenSea entitlement-required separately from unknown', async () => {
    mocks.NftCollection.findById.mockResolvedValue({
      _id: 'col_1',
      chain: 'base',
      contract: '0x0000000000000000000000000000000000000001',
      platform: 'opensea',
      slug: 'perpsquad',
    });
    mocks.Stage.find.mockReturnValue({
      sort: vi.fn().mockResolvedValue([
        stage({
          _id: 'stage_signed',
          type: 'signed',
          label: 'PERPs TEAM',
          raw: { uuid: 'team-stage' },
        }),
      ]),
    });

    const resolveStage = vi
      .fn()
      .mockRejectedValue(
        new AppError('OPENSEA_ENTITLEMENT_REQUIRED', 'No eligibility entitlement'),
      );
    const service = new EligibilityService({} as never, redis(), {
      resolveStage,
    } as never);

    const result = await service.check('drop_1', 'stage_signed', [WALLET], USER);

    expect(result.results[0]).toMatchObject({
      result: 'entitlement_required',
      confidence: 'authenticated',
    });
    expect(resolveStage).toHaveBeenCalledWith(
      USER,
      'perpsquad',
      WALLET,
      'team-stage',
      '1000000000000000',
    );
  });

  it('checks an OpenSea allowlist stage before on-chain fallback', async () => {
    mocks.NftCollection.findById.mockResolvedValue({
      _id: 'col_1',
      chain: 'base',
      contract: '0x0000000000000000000000000000000000000001',
      platform: 'opensea',
      slug: 'perpsquad',
    });
    mocks.Stage.find.mockReturnValue({
      sort: vi.fn().mockResolvedValue([
        stage({
          _id: 'stage_allowlist',
          type: 'allowlist',
          label: 'PERPs GTD',
          raw: { uuid: 'gtd-stage' },
        }),
      ]),
    });

    const resolveStage = vi.fn().mockResolvedValue({
      found: true,
      eligible: true,
      stageUuid: 'gtd-stage',
      priceWei: '1000000000000000',
      maxMintable: 2,
      reason: 'Wallet is eligible for this stage',
    });
    const service = new EligibilityService({} as never, redis(), {
      resolveStage,
    } as never);

    const result = await service.check('drop_1', 'stage_allowlist', [WALLET], USER);

    expect(resolveStage).toHaveBeenCalledWith(
      USER,
      'perpsquad',
      WALLET,
      'gtd-stage',
      '1000000000000000',
    );
    expect(result.results[0]).toMatchObject({
      result: 'eligible',
      confidence: 'authenticated',
      maxMintable: 2,
    });
  });

  it('resolves authenticated eligibility for each wallet independently', async () => {
    mocks.NftCollection.findById.mockResolvedValue({
      _id: 'col_1',
      chain: 'base',
      contract: '0x0000000000000000000000000000000000000001',
      platform: 'opensea',
      slug: 'perpsquad',
    });
    mocks.Stage.find.mockReturnValue({
      sort: vi.fn().mockResolvedValue([
        stage({
          _id: 'stage_signed',
          type: 'signed',
          label: 'PERPs TEAM',
          raw: { uuid: 'team-stage' },
        }),
      ]),
    });

    const resolveStage = vi.fn(async (_userId: string, _slug: string, wallet: string) => ({
      found: true,
      eligible: wallet === WALLET,
      stageUuid: 'team-stage',
      priceWei: '1000000000000000',
      maxMintable: 1,
      reason: wallet === WALLET ? 'Wallet is eligible' : 'Wallet is not eligible',
    }));
    const service = new EligibilityService({} as never, redis(), { resolveStage } as never);

    const result = await service.check('drop_1', 'stage_signed', [WALLET, OTHER_WALLET], USER);

    expect(resolveStage).toHaveBeenCalledTimes(2);
    expect(resolveStage).toHaveBeenCalledWith(
      USER,
      'perpsquad',
      WALLET,
      'team-stage',
      '1000000000000000',
    );
    expect(resolveStage).toHaveBeenCalledWith(
      USER,
      'perpsquad',
      OTHER_WALLET,
      'team-stage',
      '1000000000000000',
    );
    expect(result.results).toMatchObject([
      { wallet: WALLET, result: 'eligible' },
      { wallet: OTHER_WALLET, result: 'ineligible' },
    ]);
  });

  it('does not reuse authenticated eligibility cached for another account', async () => {
    mocks.NftCollection.findById.mockResolvedValue({
      _id: 'col_1',
      chain: 'base',
      contract: '0x0000000000000000000000000000000000000001',
      platform: 'opensea',
      slug: 'perpsquad',
    });
    mocks.Stage.find.mockReturnValue({
      sort: vi.fn().mockResolvedValue([
        stage({
          _id: 'stage_signed',
          type: 'signed',
          label: 'PERPs TEAM',
          raw: { uuid: 'team-stage' },
        }),
      ]),
    });

    const resolveStage = vi.fn().mockResolvedValue({
      found: true,
      eligible: true,
      stageUuid: 'team-stage',
      priceWei: '1000000000000000',
      maxMintable: 1,
      reason: 'Wallet is eligible',
    });
    const service = new EligibilityService({} as never, redis(), { resolveStage } as never);

    await service.check('drop_1', 'stage_signed', [WALLET], USER);
    await service.check('drop_1', 'stage_signed', [WALLET], 'user_2');
    // The same account and wallet can reuse its own cached result.
    await service.check('drop_1', 'stage_signed', [WALLET], USER);

    expect(resolveStage).toHaveBeenCalledTimes(2);
  });

  it('reports authenticated stages as unknown without a signed-in account', async () => {
    mocks.NftCollection.findById.mockResolvedValue({
      _id: 'col_1',
      chain: 'base',
      contract: '0x0000000000000000000000000000000000000001',
      platform: 'opensea',
      slug: 'perpsquad',
    });
    mocks.Stage.find.mockReturnValue({
      sort: vi.fn().mockResolvedValue([
        stage({
          _id: 'stage_signed',
          type: 'signed',
          label: 'PERPs TEAM',
          raw: { uuid: 'team-stage' },
        }),
      ]),
    });

    const resolveStage = vi.fn();
    const service = new EligibilityService({} as never, redis(), { resolveStage } as never);

    const result = await service.check('drop_1', 'stage_signed', [WALLET], undefined);

    expect(resolveStage).not.toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({
      result: 'unknown',
      confidence: 'authenticated',
    });
  });
});
