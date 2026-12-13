import { describe, expect, it } from 'vitest';
import { isSessionActiveForWallet, normalizeWallet, WalletRequestEpoch } from './opensea-session';

const WALLET_A = '0x1111111111111111111111111111111111111111';
const WALLET_B = '0x2222222222222222222222222222222222222222';

describe('normalizeWallet', () => {
  it('lowercases valid addresses', () => {
    expect(normalizeWallet(WALLET_A.toUpperCase().replace('0X', '0x'))).toBe(WALLET_A);
  });

  it('rejects missing and malformed addresses', () => {
    expect(normalizeWallet(undefined)).toBeNull();
    expect(normalizeWallet(null)).toBeNull();
    expect(normalizeWallet('')).toBeNull();
    expect(normalizeWallet('0x123')).toBeNull();
  });
});

describe('isSessionActiveForWallet', () => {
  const session = {
    verified: true,
    address: WALLET_A,
    expiresAt: '2030-01-01T00:00:00.000Z',
  };

  it('accepts the wallet that owns the session', () => {
    expect(isSessionActiveForWallet(session, WALLET_A, Date.parse('2029-01-01'))).toBe(true);
  });

  it('does not accept a different wallet', () => {
    expect(isSessionActiveForWallet(session, WALLET_B, Date.parse('2029-01-01'))).toBe(false);
  });

  it('ignores case differences', () => {
    expect(
      isSessionActiveForWallet(
        { ...session, address: WALLET_A.toUpperCase().replace('0X', '0x') },
        WALLET_A,
        Date.parse('2029-01-01'),
      ),
    ).toBe(true);
  });

  it('rejects an expired session', () => {
    expect(
      isSessionActiveForWallet(
        { ...session, expiresAt: '2020-01-01T00:00:00.000Z' },
        WALLET_A,
        Date.parse('2029-01-01'),
      ),
    ).toBe(false);
  });

  it('rejects an unparseable expiry', () => {
    expect(isSessionActiveForWallet({ ...session, expiresAt: 'soon' }, WALLET_A, Date.now())).toBe(
      false,
    );
  });

  it('rejects a session with an error or without verification', () => {
    expect(
      isSessionActiveForWallet(
        { ...session, error: { code: 'OPENSEA_SESSION_EXPIRED' } },
        WALLET_A,
        Date.parse('2029-01-01'),
      ),
    ).toBe(false);
    expect(
      isSessionActiveForWallet({ ...session, verified: false }, WALLET_A, Date.parse('2029-01-01')),
    ).toBe(false);
  });

  it('rejects a missing or unconnected wallet', () => {
    expect(isSessionActiveForWallet(session, null)).toBe(false);
    expect(isSessionActiveForWallet(session, undefined)).toBe(false);
  });
});

describe('WalletRequestEpoch', () => {
  it('marks a request as current for the wallet that started it', () => {
    const epoch = new WalletRequestEpoch();
    const token = epoch.begin(WALLET_A);

    expect(epoch.isCurrent(token, WALLET_A)).toBe(true);
    expect(epoch.isCurrent(token, WALLET_B)).toBe(false);
  });

  it('invalidates an in-flight request when the wallet switches', () => {
    const epoch = new WalletRequestEpoch();
    const forA = epoch.begin(WALLET_A);
    const forB = epoch.begin(WALLET_B);

    expect(epoch.isCurrent(forA, WALLET_A)).toBe(false);
    expect(epoch.isCurrent(forB, WALLET_B)).toBe(true);
  });

  it('treats an older response for the same wallet as stale', () => {
    const epoch = new WalletRequestEpoch();
    const first = epoch.begin(WALLET_A);
    const second = epoch.begin(WALLET_A);

    expect(epoch.isCurrent(first, WALLET_A)).toBe(false);
    expect(epoch.isCurrent(second, WALLET_A)).toBe(true);
  });

  it('invalidates in-flight work on disconnect', () => {
    const epoch = new WalletRequestEpoch();
    const forA = epoch.begin(WALLET_A);

    epoch.invalidate();

    expect(epoch.isCurrent(forA, WALLET_A)).toBe(false);
    expect(epoch.isCurrent(forA, null)).toBe(false);
  });

  it('rejects any token once the wallet becomes null', () => {
    const epoch = new WalletRequestEpoch();
    const forA = epoch.begin(WALLET_A);
    epoch.begin(null);

    expect(epoch.isCurrent(forA, null)).toBe(false);
  });
});
