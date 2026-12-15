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
import { sealPrivateKey, type ImportIntent } from '@/lib/import-envelope';
import { resolveImportKey } from '@/lib/seed-phrase';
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
  burnAfterMint?: boolean;
  ephemeralExpiresAt?: string;
}

interface MeResponse {
  user: { id: string; displayName?: string };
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
  const [status, setStatus] = useState<'idle' | 'loading' | 'signing' | 'vault' | 'import'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [vaultLabel, setVaultLabel] = useState('');
  const [importKey, setImportKey] = useState('');
  const [burnAfterMint, setBurnAfterMint] = useState(false);
  const [deleteImmediately, setDeleteImmediately] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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

  async function generateVaultWallet() {
    setStatus('vault');
    setError(null);
    try {
      await apiFetch('/v1/wallets', {
        method: 'POST',
        body: JSON.stringify({
          count: 1,
          ...(vaultLabel ? { label: vaultLabel } : {}),
          chainScope: [],
          burnAfterMint,
        }),
      });
      setVaultLabel('');
      await loadMe();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setStatus('idle');
    }
  }

  async function importVaultWallet() {
    setStatus('vault');
    setError(null);
    try {
      const privateKey = await resolveImportKey(importKey);
      if (!privateKey) {
        setError('Enter a valid 32-byte private key or 12–24 word seed phrase');
        return;
      }

      const intent = await apiFetch<ImportIntent>('/v1/wallets/import/intent', {
        method: 'POST',
        body: '{}',
      });
      const envelope = await sealPrivateKey(intent, privateKey);

      await apiFetch('/v1/wallets/import', {
        method: 'POST',
        body: JSON.stringify({
          token: intent.token,
          envelope,
          ...(vaultLabel ? { label: vaultLabel } : {}),
          chainScope: [],
          burnAfterMint,
          ...(burnAfterMint ? { ephemeral: !deleteImmediately } : {}),
        }),
      });
      setImportKey('');
      setVaultLabel('');
      await loadMe();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setStatus('idle');
    }
  }

  async function exportVaultWallet(wallet: WalletSummary) {
    if (!address) return;
    setExportingId(wallet.id);
    setError(null);
    setNotice(null);

    try {
      const nonce = await apiFetch<NonceResponse>(
        `/v1/wallets/${encodeURIComponent(wallet.id)}/export/challenge`,
        { method: 'POST' },
      );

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

      const grant = await apiFetch<{ token: string; expiresAt: string }>(
        `/v1/wallets/${encodeURIComponent(wallet.id)}/export`,
        {
          method: 'POST',
          body: JSON.stringify({ message: prepared, signature }),
        },
      );

      window.location.assign(`/export/${encodeURIComponent(grant.token)}`);
    } catch (cause) {
      setError(errorMessage(cause));
      setExportingId(null);
    }
  }

  async function rotateVaultWallet(wallet: WalletSummary) {
    if (
      !window.confirm(
        `Rotate the encryption key for ${shortAddress(wallet.address)}? The key itself does not change.`,
      )
    ) {
      return;
    }

    setRotatingId(wallet.id);
    setError(null);
    setNotice(null);

    try {
      await apiFetch(`/v1/wallets/${encodeURIComponent(wallet.id)}/rotate`, {
        method: 'POST',
      });
      setNotice(`Rotated the encryption key for ${shortAddress(wallet.address)}.`);
      await loadMe();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRotatingId(null);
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

  const busy =
    status === 'signing' ||
    status === 'vault' ||
    signing ||
    disconnecting ||
    exportingId !== null ||
    rotatingId !== null;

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
            Use an injected wallet such as MetaMask, Rabby, or a browser wallet. Connecting never
            asks for a seed phrase or private key.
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
                  {me.wallets.length} wallet{me.wallets.length === 1 ? '' : 's'}
                </p>
              </div>

              <ul className="space-y-2">
                {me.wallets.map((wallet) => {
                  const vaultWallet =
                    wallet.custody === 'generated' || wallet.custody === 'imported';

                  return (
                    <li
                      key={wallet.id}
                      className="border-line flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-xs">{shortAddress(wallet.address)}</p>
                        <p className="text-muted mt-0.5 text-xs">
                          {wallet.label ?? wallet.custody ?? 'wallet'}
                          {vaultWallet ? ' · vault' : ''}
                          {wallet.burnAfterMint ? ' · burns after mint' : ''}
                        </p>
                        {wallet.ephemeralExpiresAt ? (
                          <p className="text-muted mt-0.5 text-xs">
                            Auto-deletes after{' '}
                            {wallet.ephemeralExpiresAt.slice(0, 16).replace('T', ' ')} UTC
                          </p>
                        ) : null}
                      </div>
                      {vaultWallet ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            className="btn btn-ghost text-xs"
                            disabled={busy}
                            onClick={() => void exportVaultWallet(wallet)}
                          >
                            {exportingId === wallet.id ? 'Signing…' : 'Export'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost text-xs"
                            disabled={busy}
                            onClick={() => void rotateVaultWallet(wallet)}
                          >
                            {rotatingId === wallet.id ? 'Rotating…' : 'Rotate'}
                          </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              {notice ? <p className="text-success text-sm">{notice}</p> : null}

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

      <div className="border-line mt-5 border-t pt-4 text-xs">
        <p className="text-muted">
          Session cookies are HttpOnly and host-only. In production they are Secure and
          SameSite=Lax.
        </p>
      </div>

      {isConnected && me && (
        <div className="mt-5 space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-muted text-xs font-semibold tracking-[0.16em] uppercase">
              Vault wallets
            </p>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={status !== 'idle' || busy}
              onClick={() => void generateVaultWallet()}
            >
              {status === 'vault' ? 'Creating…' : 'New vault wallet'}
            </button>
          </div>

          <div className="rounded-xl border border-line">
            <div className="flex flex-wrap gap-4 rounded-t-xl border-b border-line p-4">
              <button
                type="button"
                className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-all ${
                  status === 'idle'
                    ? 'bg-surface-muted text-ink'
                    : 'bg-primary text-primary-foreground'
                }`}
                disabled={status === 'vault' || busy}
                onClick={() => setStatus('idle')}
              >
                Manage wallets
              </button>
              <button
                type="button"
                className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-all ${
                  status === 'import'
                    ? 'bg-surface-muted text-ink'
                    : 'bg-primary text-primary-foreground'
                }`}
                disabled={status === 'vault' || busy}
                onClick={() => setStatus('import')}
              >
                Import wallet
              </button>
            </div>

            {status === 'vault' ? (
              <div className="p-4">
                <p className="text-muted text-sm">
                  Your vault wallet is a new, secure wallet. It can only be accessed by you, and
                  Mintiny cannot recover it.
                </p>
                <button
                  type="button"
                  className="btn btn-secondary mt-4 w-full"
                  disabled={busy}
                  onClick={() => void signOut()}
                >
                  Sign out of vault
                </button>
              </div>
            ) : status === 'import' ? (
              <div className="p-4">
                <p className="text-muted text-sm">
                  Import an existing wallet to access its funds and Mintiny features.
                </p>
                <p className="text-muted mt-2 text-xs">
                  Your browser encrypts the key before sending it; Mintiny only stores it
                  re-encrypted under its vault key. Seed phrases are validated and converted to the
                  first Ethereum account (m/44&apos;/60&apos;/0&apos;/0/0) locally and never sent to
                  Mintiny.
                </p>

                <div className="mt-4 flex flex-col gap-2">
                  <label htmlFor="import-key" className="text-sm font-medium">
                    Private key or seed phrase
                  </label>
                  <textarea
                    id="import-key"
                    className="textarea-bordered textarea h-20 resize-none"
                    placeholder="Enter your private key or 12–24 word seed phrase"
                    value={importKey}
                    onChange={(e) => setImportKey(e.target.value)}
                  />
                </div>

                <div className="mt-4 flex flex-col gap-2">
                  <label htmlFor="vault-label" className="text-sm font-medium">
                    Label (optional)
                  </label>
                  <input
                    id="vault-label"
                    className="input-bordered input"
                    placeholder="Enter a label for your wallet"
                    value={vaultLabel}
                    onChange={(e) => setVaultLabel(e.target.value)}
                  />
                </div>

                <div className="mt-4 flex items-center gap-2">
                  <input
                    id="burn-after-mint"
                    type="checkbox"
                    className="checkbox-primary checkbox"
                    checked={burnAfterMint}
                    onChange={(e) => setBurnAfterMint(e.target.checked)}
                  />
                  <label htmlFor="burn-after-mint" className="text-sm font-medium">
                    Burn after mint
                  </label>
                </div>
                {burnAfterMint ? (
                  <>
                    <p className="text-muted mt-2 text-xs">
                      Export the key first if you want to keep access. Imported keys are kept for 24
                      hours after your last mint for receipts, then removed from the vault.
                    </p>
                    <div className="mt-3 flex items-center gap-2">
                      <input
                        id="delete-immediately"
                        type="checkbox"
                        className="checkbox-primary checkbox"
                        checked={deleteImmediately}
                        onChange={(e) => setDeleteImmediately(e.target.checked)}
                      />
                      <label htmlFor="delete-immediately" className="text-sm font-medium">
                        Delete immediately after mint
                      </label>
                    </div>
                  </>
                ) : null}

                <button
                  type="button"
                  className="btn btn-primary mt-4 w-full"
                  disabled={busy}
                  onClick={() => void importVaultWallet()}
                >
                  {busy ? 'Importing…' : 'Import wallet'}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
