import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createChainClient: vi.fn(),
  estimateGasFeePresets: vi.fn(),
}));

vi.mock('@mintiny/chains', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mintiny/chains')>();
  return {
    ...actual,
    createChainClient: mocks.createChainClient,
    estimateGasFeePresets: mocks.estimateGasFeePresets,
  };
});

import { GasService } from './gas.service';

function env(overrides: Record<string, unknown> = {}) {
  return {
    GAS_CACHE_TTL_SEC: 15,
    GAS_STALE_TTL_SEC: 300,
    RPC_TIMEOUT_MS: 5_000,
    ...overrides,
  } as never;
}

function redis() {
  const values = new Map<string, string>();
  return {
    values,
    get: vi.fn(async (key: string) => values.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
      return 'OK';
    }),
  } as never;
}

function estimates() {
  return [
    {
      preset: 'low',
      mode: 'eip1559',
      maxFeePerGas: 16_000_000_000n,
      maxPriorityFeePerGas: 2n,
      feePerGas: 16_000_000_000n,
    },
    {
      preset: 'standard',
      mode: 'eip1559',
      maxFeePerGas: 20_000_000_000n,
      maxPriorityFeePerGas: 2n,
      feePerGas: 20_000_000_000n,
    },
    {
      preset: 'fast',
      mode: 'eip1559',
      maxFeePerGas: 25_000_000_000n,
      maxPriorityFeePerGas: 3n,
      feePerGas: 25_000_000_000n,
    },
    {
      preset: 'aggressive',
      mode: 'eip1559',
      maxFeePerGas: 30_000_000_000n,
      maxPriorityFeePerGas: 3n,
      feePerGas: 30_000_000_000n,
    },
  ];
}

describe('GasService', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.createChainClient.mockReturnValue({});
    mocks.estimateGasFeePresets.mockResolvedValue(estimates());
  });

  it('returns chain gas presets in gwei and caches the snapshot', async () => {
    const cache = redis();
    const service = new GasService(env(), cache);

    const result = await service.getChainGas('base');

    expect(mocks.estimateGasFeePresets).toHaveBeenCalledWith({});
    expect(result).toMatchObject({
      chain: 'base',
      symbol: 'ETH',
      decimals: 18,
      stale: false,
      presets: {
        low: { preset: 'low', mode: 'eip1559', feePerGasWei: '16000000000', gwei: 16 },
        standard: { feePerGasWei: '20000000000', gwei: 20 },
        fast: { feePerGasWei: '25000000000', gwei: 25 },
        aggressive: { feePerGasWei: '30000000000', gwei: 30 },
      },
    });
    expect(cache.set).toHaveBeenCalledWith('gas:v1:base', expect.any(String), 'EX', 300);
  });

  it('uses the chain native currency metadata', async () => {
    const result = await new GasService(env(), redis()).getChainGas('arc');

    expect(result.symbol).toBe('USDC');
  });

  it('serves a fresh cache without touching the RPC', async () => {
    const cache = redis();
    await cache.set(
      'gas:v1:base',
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        presets: { low: { preset: 'low', gwei: 1 } },
      }),
    );

    const result = await new GasService(env(), cache).getChainGas('base');

    expect(mocks.estimateGasFeePresets).not.toHaveBeenCalled();
    expect(result.presets.low?.gwei).toBe(1);
    expect(result.stale).toBe(false);
  });

  it('falls back to the last good estimate when the RPC fails', async () => {
    const cache = redis();
    await cache.set(
      'gas:v1:base',
      JSON.stringify({
        updatedAt: new Date(Date.now() - 60_000).toISOString(),
        presets: { low: { preset: 'low', gwei: 0.01 } },
      }),
    );
    mocks.estimateGasFeePresets.mockRejectedValue(new Error('rpc down'));

    const result = await new GasService(env(), cache).getChainGas('base');

    expect(result.stale).toBe(true);
    expect(result.presets.low?.gwei).toBe(0.01);
  });

  it('reports dependency unavailable without a fallback', async () => {
    mocks.estimateGasFeePresets.mockRejectedValue(new Error('rpc down'));

    await expect(new GasService(env(), redis()).getChainGas('base')).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      httpStatus: 503,
    });
  });
});
