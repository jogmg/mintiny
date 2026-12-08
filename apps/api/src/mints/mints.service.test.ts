import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  Drop: { findById: vi.fn() },
  NftCollection: { findById: vi.fn() },
  Stage: { findById: vi.fn() },
  Wallet: { findOne: vi.fn() },
  Quote: {
    create: vi.fn(),
    findOne: vi.fn(),
    findById: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
}));

vi.mock('@mintiny/db', () => mocks);
vi.mock('@mintiny/adapters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mintiny/adapters')>();
  return { ...actual, createDefaultRegistry: () => ({ find: vi.fn() }) };
});
vi.mock('@mintiny/chains', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mintiny/chains')>();
  return { ...actual, createChainClient: vi.fn() };
});

import { MintsService } from './mints.service';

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

const stage = () => ({
  _id: 'stage_1',
  dropId: 'drop_1',
  index: 0,
  type: 'public',
  label: 'Public',
  priceWei: '1000000000000000',
  currency: { symbol: 'ETH', decimals: 18 },
  createdAt: new Date(),
  updatedAt: new Date(),
});

function quote(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'quote_1',
    userId: 'user_1',
    walletId: 'wallet_1',
    stageId: 'stage_1',
    quantity: 2,
    unitPriceWei: '1000000000000000',
    totalPriceWei: '2000000000000000',
    gasUnits: '100000',
    gasWei: '50000000000000',
    totalWei: '2050000000000000',
    currency: { symbol: 'ETH', decimals: 18 },
    protection: { mode: 'auto', baselineUnitWei: '1000000000000000' },
    simulationOk: true,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('MintsService quote lifecycle', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('retrieves an unexpired quote for its owner', async () => {
    mocks.Quote.findOne.mockReturnValue({ lean: vi.fn().mockResolvedValue(quote()) });
    mocks.Stage.findById.mockResolvedValue(stage());
    const service = new MintsService({} as never, redis());

    const result = await service.getQuote('user_1', 'quote_1');

    expect(result.quoteId).toBe('quote_1');
    expect(result.estimatedTotalWei).toBe('2050000000000000');
  });

  it('rejects an expired quote', async () => {
    mocks.Quote.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(quote({ expiresAt: new Date(Date.now() - 1000) })),
    });
    const service = new MintsService({} as never, redis());

    await expect(service.getQuote('user_1', 'quote_1')).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('consumes a quote atomically and rejects a second use', async () => {
    const consumed = quote({ consumedAt: new Date() });
    mocks.Quote.findOneAndUpdate
      .mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(consumed) })
      .mockReturnValueOnce({ lean: vi.fn().mockResolvedValue(null) });
    mocks.Quote.findById.mockReturnValue({ lean: vi.fn().mockResolvedValue(consumed) });
    const service = new MintsService({} as never, redis());

    await expect(service.consumeQuote('user_1', 'quote_1')).resolves.toMatchObject({
      _id: 'quote_1',
    });
    await expect(service.consumeQuote('user_1', 'quote_1')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});
