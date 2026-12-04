'use client';

import { useCallback, useEffect, useState } from 'react';
import { SiweMessage } from 'siwe';
import {
  ConnectorAlreadyConnectedError,
  useAccount,
  useChainId,
  useConnect,
  useDisconnect,
  useSignMessage,
} from 'wagmi';
import { apiFetch } from '@/lib/api';
import { wagmiConfig } from '@/lib/wagmi';

interface NonceResponse {
  nonce: string;
  domain: string;
  uri: string;
  issuedAt: string;
  statement: string;
}

interface WalletSummary {
  id: string;
  address: string;
  label?: string;
  custody?: string;
}

interface MeResponse {
  user: { id: string; displayName?: string; plan?: string };
  wallets: WalletSummary[];
  identities: unknown[];
  session?: { address: string };
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function errorMessage(cause: unknown): string {
  if (!(cause instanceof Error)) return 'Something went wrong';
  const code = (cause as Error & { code?: string }).code;
  return code ? `${cause.message} (${code})` : cause.message;
}

export function WalletPanel() {
  const [mounted, setMounted] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'signing'>('idle');
  const [error, setError] = useState<string | null>(null);

  const { address, isConnected, chain } = useAccount();
  const chainId = useChainId();
  const { connectors, connectAsync, isPending: connecting, error: connectError } = useConnect();
  const { disconnectAsync, isPending: disconnecting } = useDisconnect();
  const { signMessageAsync, isPending: signing } = useSignMessage();

  const sessionAddress = me?.session?.address?.toLowerCase() ?? null;
  const connectedAddress = address?.toLowerCase() ?? null;
  const matchesSession = Boolean(me && sessionAddress && sessionAddress === connectedAddress);

  const loadMe = useCallback(async () => {
    setStatus('loading');
    try {
      const response = await apiFetch<MeResponse>('/v1/auth/me');
      setMe(response);
      setError(null);
    } catch {
      setMe(null);
    } finally {
      setStatus('idle');
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    void loadMe();
  }, [loadMe]);

  async function hardDisconnect() {
    try {
      await disconnectAsync();
    } catch {
      // Some wallets refuse to revoke permissions. Force wagmi back to a clean
      // state so the next connect does not fail with "Connector already connected".
      wagmiConfig.setState((state) => ({
        ...state,
        connections: new Map(),
        current: null,
        status: 'disconnected',
      }));
    }
  }

  async function handleConnect() {
    const connector = connectors[0];
    if (!connector) return;
    setError(null);

    try {
      await connectAsync({ connector });
    } catch (cause) {
      const alreadyConnected =
        cause instanceof ConnectorAlreadyConnectedError ||
        (cause instanceof Error && /already connected/i.test(cause.message));

      if (!alreadyConnected) {
        setError(errorMessage(cause));
        return;
      }

      // Stale wagmi state: reset the connection, then retry once.
      await hardDisconnect();
      try {
        await connectAsync({ connector });
      } catch (retryCause) {
        setError(errorMessage(retryCause));
      }
    }
  }

  async function signIn() {
    if (!address) return;
    setStatus('signing');
    setError(null);

    try {
      const nonce = await apiFetch<NonceResponse>('/v1/auth/nonce', {
        method: 'POST',
        body: JSON.stringify({ address }),
      });

      const message = new SiweMessage({
        domain: nonce.domain,
        address,
        statement: nonce.statement,
        uri: nonce.uri,
        version: '1',
        chainId,
        nonce: nonce.nonce,
        issuedAt: nonce.issuedAt,
      });

      const prepared = message.prepareMessage();
      const signature = await signMessageAsync({ message: prepared });

      await apiFetch('/v1/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ message: prepared, signature }),
      });

      await loadMe();
    } catch (cause) {
      setError(errorMessage(cause));
      setStatus('idle');
    }
  }

  async function signOut() {
    try {
      if (me) {
        await apiFetch('/v1/auth/logout', { method: 'POST' });
      }
    } catch {
      // Clearing local state still signs this browser out.
    } finally {
      setMe(null);
      setError(null);
      await hardDisconnect();
    }
  }

  if (!mounted) {
    return (
      <div className="card p-6">
        <div className="bg-surface-muted h-5 w-32 animate-pulse rounded" />
        <div className="bg-surface-muted mt-4 h-10 w-full animate-pulse rounded-lg" />
      </div>
    );
  }

  const busy = status === 'signing' || signing || disconnecting;

  return (
    <div className="card p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-muted text-xs font-semibold tracking-[0.16em] uppercase">Wallet</p>
          <h2 className="mt-1 text-xl font-semibold">
            {matchesSession
              ? 'Signed in'
              : isConnected
                ? me
                  ? 'Switch account'
                  : 'Ready to sign in'
                : 'Connect a wallet'}
          </h2>
        </div>
        <span
          className={`mt-1 h-2.5 w-2.5 rounded-full ${
            matchesSession ? 'bg-success' : isConnected ? 'bg-warning' : 'bg-muted'
          }`}
          aria-hidden="true"
        />
      </div>

      {!isConnected ? (
        <div className="mt-5 space-y-4">
          <p className="text-muted text-sm">
            Use an injected wallet such as MetaMask, Rabby, or a browser wallet. Mintiny never asks
            for a seed phrase or private key.
          </p>
          <button
            type="button"
            className="btn btn-primary w-full"
            disabled={connecting || connectors.length === 0}
            onClick={() => void handleConnect()}
          >
            {connecting ? 'Connecting…' : 'Connect injected wallet'}
          </button>
          {connectError ? <p className="text-danger text-sm">{connectError.message}</p> : null}
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="bg-surface-muted flex items-center justify-between gap-3 rounded-xl px-4 py-3">
            <div>
              <p className="font-mono text-sm">{address ? shortAddress(address) : 'Unknown'}</p>
              <p className="text-muted mt-0.5 text-xs">{chain?.name ?? 'Unknown network'}</p>
            </div>
            <button
              type="button"
              className="btn btn-ghost text-xs"
              disabled={busy}
              onClick={() => void signOut()}
            >
              {disconnecting ? 'Disconnecting…' : 'Disconnect'}
            </button>
          </div>

          {matchesSession && me ? (
            <div className="space-y-3">
              <div className="border-line rounded-xl border border-dashed px-4 py-3">
                <p className="text-muted text-xs">Mintiny account</p>
                <p className="mt-1 text-sm font-medium">
                  {me.user.displayName ?? shortAddress(me.wallets[0]?.address ?? '')}
                </p>
                <p className="text-muted mt-1 text-xs">
                  {me.wallets.length} wallet{me.wallets.length === 1 ? '' : 's'} ·{' '}
                  {me.user.plan ?? 'free'} plan
                </p>
              </div>

              <ul className="space-y-2">
                {me.wallets.map((wallet) => (
                  <li
                    key={wallet.id}
                    className="border-line flex items-center justify-between rounded-lg border px-3 py-2 text-sm"
                  >
                    <span className="font-mono text-xs">{shortAddress(wallet.address)}</span>
                    <span className="text-muted text-xs">
                      {wallet.label ?? wallet.custody ?? 'wallet'}
                    </span>
                  </li>
                ))}
              </ul>

              <button
                type="button"
                className="btn btn-secondary w-full"
                disabled={busy}
                onClick={() => void signOut()}
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {me && sessionAddress ? (
                <p className="text-muted text-sm">
                  You are signed in as{' '}
                  <span className="text-ink font-mono">{shortAddress(sessionAddress)}</span>. Sign
                  in with{' '}
                  <span className="text-ink font-mono">{shortAddress(connectedAddress ?? '')}</span>{' '}
                  to switch accounts.
                </p>
              ) : (
                <p className="text-muted text-sm">
                  Sign a short message to prove you control this wallet. The signature cannot move
                  funds.
                </p>
              )}
              <button
                type="button"
                className="btn btn-primary w-full"
                disabled={busy || status === 'loading'}
                onClick={() => void signIn()}
              >
                {status === 'signing' || signing
                  ? 'Waiting for signature…'
                  : status === 'loading'
                    ? 'Checking session…'
                    : 'Sign in with Ethereum'}
              </button>
            </div>
          )}

          {error ? <p className="text-danger text-sm">{error}</p> : null}
        </div>
      )}

      <p className="text-muted border-line mt-5 border-t pt-4 text-xs">
        Session cookies are HttpOnly and host-only. In production they are Secure and SameSite=Lax.
      </p>
    </div>
  );
}
