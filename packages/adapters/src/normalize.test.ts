import { describe, expect, it } from 'vitest';
import { makeStage, nativeCurrency, sortStages, stageStatus } from './normalize';

describe('normalize', () => {
  it('maps native currencies per chain', () => {
    expect(nativeCurrency('base')).toEqual({ symbol: 'ETH', decimals: 18 });
    expect(nativeCurrency('polygon').symbol).toBe('POL');
    expect(nativeCurrency('bsc').symbol).toBe('BNB');
    expect(nativeCurrency('avalanche').symbol).toBe('AVAX');
    expect(nativeCurrency('arc')).toEqual({ symbol: 'USDC', decimals: 18 });
    expect(nativeCurrency('unknown').symbol).toBe('ETH');
  });

  it('computes stage status from start and end times', () => {
    const now = new Date('2026-12-05T12:00:00Z');
    const base = {
      index: 0,
      type: 'public' as const,
      label: 'Public',
      priceWei: '0',
      currency: { symbol: 'ETH', decimals: 18 },
    };

    expect(
      stageStatus(makeStage({ ...base, startTime: new Date('2026-12-05T13:00:00Z') }), now),
    ).toBe('upcoming');

    expect(
      stageStatus(
        makeStage({
          ...base,
          startTime: new Date('2026-12-05T11:00:00Z'),
          endTime: new Date('2026-12-05T13:00:00Z'),
        }),
        now,
      ),
    ).toBe('live');

    expect(
      stageStatus(
        makeStage({
          ...base,
          startTime: new Date('2026-12-05T10:00:00Z'),
          endTime: new Date('2026-12-05T11:00:00Z'),
        }),
        now,
      ),
    ).toBe('ended');

    expect(stageStatus(makeStage(base), now)).toBe('unknown');
  });

  it('sorts stages by start time and reindexes them', () => {
    const stages = [
      makeStage({
        index: 2,
        type: 'public',
        label: 'Public',
        startTime: new Date('2026-12-05T12:00:00Z'),
        priceWei: '0',
        currency: { symbol: 'ETH', decimals: 18 },
      }),
      makeStage({
        index: 1,
        type: 'allowlist',
        label: 'Allowlist',
        startTime: new Date('2026-12-05T10:00:00Z'),
        priceWei: '0',
        currency: { symbol: 'ETH', decimals: 18 },
      }),
    ];

    expect(sortStages(stages).map((stage) => [stage.label, stage.index])).toEqual([
      ['Allowlist', 0],
      ['Public', 1],
    ]);
  });
});
