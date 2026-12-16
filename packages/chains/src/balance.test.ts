import { describe, expect, it, vi } from 'vitest';
import { formatNativeAmount, nativeCurrencyFor, readNativeBalance } from './balance';

describe('readNativeBalance', () => {
  it('returns the balance reported by the client', async () => {
    const getBalance = vi.fn().mockResolvedValue(1_500n);
    const address = '0x1111111111111111111111111111111111111111';

    await expect(readNativeBalance({ getBalance } as never, address)).resolves.toBe(1_500n);
    expect(getBalance).toHaveBeenCalledWith({ address });
  });

  it('returns undefined instead of throwing when the read fails', async () => {
    const getBalance = vi.fn().mockRejectedValue(new Error('rpc unavailable'));

    await expect(
      readNativeBalance({ getBalance } as never, '0x1111111111111111111111111111111111111111'),
    ).resolves.toBeUndefined();
  });
});

describe('formatNativeAmount', () => {
  it('trims padded zeros and keeps the currency symbol', () => {
    expect(formatNativeAmount(1_000_000_000_000_000_000n, 'base')).toBe('1 ETH');
    expect(formatNativeAmount(1_500_000_000_000_000n, 'base')).toBe('0.0015 ETH');
  });

  it('renders zero without a decimal point', () => {
    expect(formatNativeAmount(0n, 'base')).toBe('0 ETH');
    expect(formatNativeAmount(1_000_000_000_000_000_000n, 'arc')).toBe('1 USDC');
  });
});

describe('nativeCurrencyFor', () => {
  it('exposes the chain native currency metadata', () => {
    expect(nativeCurrencyFor('base')).toEqual({ symbol: 'ETH', decimals: 18 });
    expect(nativeCurrencyFor('arc')).toEqual({ symbol: 'USDC', decimals: 18 });
  });
});
