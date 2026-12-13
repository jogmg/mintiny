/**
 * Wallet-scoped helpers for the OpenSea verification panel.
 *
 * Verification state must never be shared between wallets. The API already
 * keys sessions by (account, wallet); these helpers keep the browser from
 * ever attributing one wallet's session or response to another.
 */

export interface OpenSeaSessionView {
  verified?: boolean;
  address?: string;
  expiresAt?: string;
  error?: { code?: string; message?: string };
}

/** Lowercase a valid EVM address, or return null for anything else. */
export function normalizeWallet(address?: string | null): string | null {
  if (typeof address !== 'string') return null;
  const normalized = address.trim().toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(normalized) ? normalized : null;
}

/**
 * True only when the status belongs to `wallet`, is verified, has no recorded
 * error, and has not expired. A stale label from another wallet can therefore
 * never satisfy this check.
 */
export function isSessionActiveForWallet(
  session: OpenSeaSessionView | null | undefined,
  wallet?: string | null,
  now: number = Date.now(),
): boolean {
  const target = normalizeWallet(wallet);
  if (!target || !session?.verified || session.error) return false;
  if (normalizeWallet(session.address) !== target) return false;
  if (session.expiresAt) {
    const expires = Date.parse(session.expiresAt);
    if (!Number.isFinite(expires) || expires <= now) return false;
  }
  return true;
}

export interface WalletRequestToken {
  wallet: string | null;
  epoch: number;
}

/**
 * Bumps an epoch whenever the active wallet changes or a newer request starts.
 * A response carrying an older token is stale and must be discarded, which is
 * what prevents a delayed request from a previous wallet overwriting the
 * currently connected wallet's state.
 */
export class WalletRequestEpoch {
  private epoch = 0;
  private wallet: string | null = null;

  begin(wallet?: string | null): WalletRequestToken {
    this.wallet = normalizeWallet(wallet);
    this.epoch += 1;
    return { wallet: this.wallet, epoch: this.epoch };
  }

  /** Discard every in-flight request without starting a new one. */
  invalidate(): void {
    this.epoch += 1;
  }

  isCurrent(token: WalletRequestToken, wallet?: string | null): boolean {
    return token.epoch === this.epoch && token.wallet === normalizeWallet(wallet);
  }
}
