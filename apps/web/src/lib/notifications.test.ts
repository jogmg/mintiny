import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatUnreadCount,
  getUnreadNotificationCount,
  refreshUnreadNotificationCount,
  resetUnreadNotificationCount,
  setUnreadNotificationCount,
} from './notifications';

function response(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

describe('unread notification store', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetUnreadNotificationCount();
  });

  it('clears the shared count immediately on reset', () => {
    setUnreadNotificationCount(7);
    expect(getUnreadNotificationCount()).toBe(7);

    resetUnreadNotificationCount();
    expect(getUnreadNotificationCount()).toBeNull();
  });

  it('ignores an in-flight response from the previous account after reset', async () => {
    let finish: (result: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      ),
    );

    const pending = refreshUnreadNotificationCount();
    resetUnreadNotificationCount();
    setUnreadNotificationCount(2);

    finish(response({ count: 9 }));
    await expect(pending).resolves.toBe(2);
    expect(getUnreadNotificationCount()).toBe(2);
  });

  it('starts a fresh request after reset instead of reusing the old one', async () => {
    let calls = 0;
    let finishFirst: (result: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        calls += 1;
        if (calls === 1) {
          return new Promise<Response>((resolve) => {
            finishFirst = resolve;
          });
        }
        return Promise.resolve(response({ count: 1 }));
      }),
    );

    const first = refreshUnreadNotificationCount();
    resetUnreadNotificationCount();
    const second = refreshUnreadNotificationCount();

    await expect(second).resolves.toBe(1);
    finishFirst(response({ count: 5 }));
    await first;
    expect(calls).toBe(2);
    expect(getUnreadNotificationCount()).toBe(1);
  });
});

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
