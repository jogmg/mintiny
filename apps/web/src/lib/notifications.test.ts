import { describe, expect, it } from 'vitest';
import { formatUnreadCount } from './notifications';

describe('formatUnreadCount', () => {
  it('hides zero and invalid counts', () => {
    expect(formatUnreadCount(0)).toBe('');
    expect(formatUnreadCount(-3)).toBe('');
    expect(formatUnreadCount(Number.NaN)).toBe('');
    expect(formatUnreadCount(Number.POSITIVE_INFINITY)).toBe('');
  });

  it('keeps counts up to three digits exact', () => {
    expect(formatUnreadCount(1)).toBe('1');
    expect(formatUnreadCount(42)).toBe('42');
    expect(formatUnreadCount(999)).toBe('999');
  });

  it('compacts four-digit counts to K notation', () => {
    expect(formatUnreadCount(1000)).toBe('1K');
    expect(formatUnreadCount(1234)).toBe('1K+');
    expect(formatUnreadCount(5000)).toBe('5K');
    expect(formatUnreadCount(5001)).toBe('5K+');
    expect(formatUnreadCount(9999)).toBe('9K+');
  });

  it('compacts large counts to K, M, and B', () => {
    expect(formatUnreadCount(12_345)).toBe('12K+');
    expect(formatUnreadCount(999_999)).toBe('999K+');
    expect(formatUnreadCount(1_000_000)).toBe('1M');
    expect(formatUnreadCount(1_500_000)).toBe('1M+');
    expect(formatUnreadCount(1_000_000_000)).toBe('1B');
  });
});
