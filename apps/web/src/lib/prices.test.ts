import { describe, expect, it } from 'vitest';
import {
  formatCompactAmount,
  formatGweiAmount,
  formatRateAge,
  formatTokenAmount,
  formatUsd,
  isPositiveWei,
  isValidWei,
  lookupUsdPrice,
  SCHEDULE_GAS_OPTIONS,
  tokenAmountFromWei,
  totalGasWei,
  usdValueFor,
} from './prices';

describe('price lookups', () => {
  const prices = {
    ETH: { usd: 2000 },
    POL: { usd: 0.05 },
    USDC: { usd: 1 },
    BAD: { usd: 0 },
  };

  it('finds a direct rate regardless of symbol casing', () => {
    expect(lookupUsdPrice(prices, 'eth')).toBe(2000);
    expect(lookupUsdPrice(prices, ' USDC ')).toBe(1);
  });

  it('falls back across WETH and MATIC symbol aliases', () => {
    expect(lookupUsdPrice(prices, 'WETH')).toBe(2000);
    expect(lookupUsdPrice(prices, 'MATIC')).toBe(0.05);
  });

  it('ignores non-positive or unknown rates', () => {
    expect(lookupUsdPrice(prices, 'BAD')).toBeUndefined();
    expect(lookupUsdPrice(prices, 'NOPE')).toBeUndefined();
    expect(lookupUsdPrice(undefined, 'ETH')).toBeUndefined();
    expect(lookupUsdPrice(prices, '')).toBeUndefined();
  });

  it('converts wei amounts and computes USD values for known symbols', () => {
    expect(tokenAmountFromWei('1500000000000000000', 18)).toBe(1.5);
    expect(tokenAmountFromWei('1000000', 6)).toBe(1);
    expect(tokenAmountFromWei('not-wei', 18)).toBeUndefined();
    expect(usdValueFor(1.5, prices, 'ETH')).toBe(3000);
    expect(usdValueFor(2, prices, 'WETH')).toBe(4000);
    expect(usdValueFor(undefined, prices, 'ETH')).toBeUndefined();
    expect(usdValueFor(2, prices, 'NOPE')).toBeUndefined();
  });
});

describe('price formatting', () => {
  it('formats token amounts while trimming trailing zeros', () => {
    expect(formatTokenAmount('1000000000000000000', 18, 'ETH')).toBe('1 ETH');
    expect(formatTokenAmount('1500000000000000000', 18, 'ETH')).toBe('1.5 ETH');
    expect(formatTokenAmount('0', 18, 'ETH')).toBe('0 ETH');
    expect(formatTokenAmount('10500000', 6, 'USDC')).toBe('10.5 USDC');
    expect(formatTokenAmount('bad', 18, 'ETH')).toBe('bad wei');
  });

  it('formats USD values with useful precision for gas-sized and large amounts', () => {
    expect(formatUsd(1453.51)).toBe('$1,453.51');
    expect(formatUsd(0.5)).toBe('$0.50');
    expect(formatUsd(0.055134)).toBe('$0.0551');
    expect(formatUsd(0.0001234)).toBe('$0.000123');
    expect(formatUsd(0.0000001234)).toBe('$0.00000012');
    expect(formatUsd(1e-9)).toBe('<$0.00000001');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(-1)).toBe('—');
    expect(formatUsd(Number.NaN)).toBe('—');
  });

  it('compacts long floor amounts without hiding the ticker', () => {
    expect(formatCompactAmount('0.42', 'ETH')).toBe('0.42 ETH');
    expect(formatCompactAmount('0.000123456789012345', 'ETH')).toBe('0.0001235 ETH');
    expect(formatCompactAmount('12.3456789', 'POL')).toBe('12.3457 POL');
    expect(formatCompactAmount('12345.6789', 'ETH')).toBe('12345.68 ETH');
    expect(formatCompactAmount('unknown', 'ETH')).toBe('unknown ETH');
  });

  it('formats gwei amounts for gas preset labels', () => {
    expect(formatGweiAmount(16)).toBe('16');
    expect(formatGweiAmount(20.5)).toBe('20.5');
    expect(formatGweiAmount(1.234)).toBe('1.23');
    expect(formatGweiAmount(0.000000016)).toBe('0.000000016');
    expect(formatGweiAmount(Number.NaN)).toBe('—');
  });

  it('describes rate ages compactly', () => {
    const now = Date.UTC(2026, 11, 22, 12, 0, 0);
    expect(formatRateAge(new Date(now - 5_000).toISOString(), now)).toBe('just now');
    expect(formatRateAge(new Date(now - 30_000).toISOString(), now)).toBe('30s ago');
    expect(formatRateAge(new Date(now - 5 * 60_000).toISOString(), now)).toBe('5m ago');
    expect(formatRateAge(new Date(now - 2 * 3_600_000).toISOString(), now)).toBe('2h ago');
    expect(formatRateAge(new Date(now - 3 * 86_400_000).toISOString(), now)).toBe('3d ago');
    expect(formatRateAge('not-a-date', now)).toBe('update time unknown');
  });
});

describe('wei guards and gas totals', () => {
  it('validates and tests positivity of wei strings', () => {
    expect(isValidWei('0')).toBe(true);
    expect(isValidWei('1000000000000000000')).toBe(true);
    expect(isValidWei('1.5')).toBe(false);
    expect(isValidWei('abc')).toBe(false);
    expect(isPositiveWei('1')).toBe(true);
    expect(isPositiveWei(1n)).toBe(true);
    expect(isPositiveWei('0')).toBe(false);
    expect(isPositiveWei('oops')).toBe(false);
  });

  it('sums per-wallet gas and skips unknown entries', () => {
    expect(totalGasWei([{ gasWei: '100' }, { gasWei: '250' }])).toBe(350n);
    expect(totalGasWei([{ gasWei: '100' }, {}, { gasWei: 'bad' }])).toBe(100n);
    expect(totalGasWei([{}, {}])).toBeUndefined();
    expect(totalGasWei([])).toBeUndefined();
    expect(totalGasWei(undefined)).toBeUndefined();
  });

  it('keeps the schedule preset names mapped to gas API presets', () => {
    expect(SCHEDULE_GAS_OPTIONS.map((option) => [option.value, option.api])).toEqual([
      ['calm', 'low'],
      ['standard', 'standard'],
      ['fast', 'fast'],
      ['aggressive', 'aggressive'],
    ]);
  });
});
