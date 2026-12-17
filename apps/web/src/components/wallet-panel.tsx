'use client';

import { useCallback, useEffect, useState } from 'react';
import { CHAINS } from '@mintiny/chains';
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
import { ConfirmDialog } from './confirm-dialog';
import { Note } from './ui';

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
  chainScope?: string[];
  ephemeral?: boolean;
  burnAfterMint?: boolean;
  keyVersion?: number;
  ephemeralExpiresAt?: string;
  lastUsedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface MeResponse {
  user: { id: string; displayName?: string };
  wallets: WalletSummary[];
  identities: unknown[];
  session?: { address: string };
}

type WalletTab = 'manage' | 'create' | 'import';

type PendingConfirmation =
  | { kind: 'rotate'; wallet: WalletSummary }
  | { kind: 'delete'; wallet: WalletSummary };

function shortAddress(address: string): string {
  if (address.length <= 10) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function walletDisplayName(wallet: WalletSummary): string {
  return wallet.label
    ? `${wallet.label} (${shortAddress(wallet.address)})`
    : shortAddress(wallet.address);
}

function errorMessage(cause: unknown): string {
  if (!(cause instanceof Error)) return 'Something went wrong';
  const code = (cause as Error & { code?: string }).code;
  return code ? `${cause.message} (${code})` : cause.message;
}

function isVaultWallet(wallet: WalletSummary): boolean {
  return wallet.custody === 'generated' || wallet.custody === 'imported';
}

function custodyLabel(custody?: string): string {
  if (custody === 'generated') return 'Generated';
  if (custody === 'imported') return 'Imported';
  if (!custody) return 'Vault';
  return custody.charAt(0).toUpperCase() + custody.slice(1);
}

function chainLabel(key: string): string {
  const chain = (CHAINS as Record<string, { name?: string }>)[key];
  return chain?.name ?? key;
}

function parseChainScope(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const key = part.trim().toLowerCase();
    if (key) seen.add(key);
  }
  return Array.from(seen);
}

function formatUtc(iso: string): string {
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

function WindowCloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      className="window-close"
      data-wallet-close
      autoFocus
      aria-label="Close wallet dialog"
      title="Close wallet dialog"
      onClick={onClose}
    >
      <span aria-hidden="true">×</span>
    </button>
  );
}

export function WalletPanel({
  onClose,
  embedded = false,
}: {
  onClose?: () => void;
  embedded?: boolean;
} = {}) {
  const [mounted, setMounted] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [tab, setTab] = useState<WalletTab>('manage');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [createLabel, setCreateLabel] = useState('');
  const [createScope, setCreateScope] = useState('');
  const [createBurnAfterMint, setCreateBurnAfterMint] = useState(false);
  const [creating, setCreating] = useState(false);

  const [importKey, setImportKey] = useState('');
  const [importLabel, setImportLabel] = useState('');
  const [importScope, setImportScope] = useState('');
  const [importBurnAfterMint, setImportBurnAfterMint] = useState(false);
  const [importDeleteImmediately, setImportDeleteImmediately] = useState(false);
  const [importing, setImporting] = useState(false);

  const [exportingId, setExportingId] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editScope, setEditScope] = useState('');
  const [editBurnAfterMint, setEditBurnAfterMint] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const { address, isConnected, chain } = useAccount();
  const chainId = useChainId();
  const { connectors, connectAsync, isPending: connecting, error: connectError } = useConnect();
  const { disconnectAsync, isPending: disconnecting } = useDisconnect();
  const { signMessageAsync, isPending: signing } = useSignMessage();

  const sessionAddress = me?.session?.address?.toLowerCase() ?? null;
  const connectedAddress = address?.toLowerCase() ?? null;
  const matchesSession = Boolean(me && sessionAddress && sessionAddress === connectedAddress);
  const vaultWallets = (me?.wallets ?? []).filter(isVaultWallet);

  const loadMe = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const response = await apiFetch<MeResponse>('/v1/auth/me');
      setMe(response);
      setError(null);
    } catch (cause) {
      if (silent) {
        setError(errorMessage(cause));
      } else {
        setMe(null);
      }
    } finally {
      if (!silent) setLoading(false);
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
    setSigningIn(true);
    setError(null);
    setNotice(null);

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
    } finally {
      setSigningIn(false);
    }
  }

  async function signOut() {
    setError(null);
    setNotice(null);
    try {
      if (me) {
        await apiFetch('/v1/auth/logout', { method: 'POST' });
      }
    } catch {
      // Clearing local state still signs this browser out.
    } finally {
      setMe(null);
      setEditingId(null);
      setTab('manage');
      await hardDisconnect();
    }
  }

  async function createVaultWallet() {
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const label = createLabel.trim();
      const response = await apiFetch<{ wallets: WalletSummary[] }>('/v1/wallets', {
        method: 'POST',
        body: JSON.stringify({
          count: 1,
          ...(label ? { label } : {}),
          chainScope: parseChainScope(createScope),
          burnAfterMint: createBurnAfterMint,
        }),
      });
      const created = response.wallets?.[0];
      setCreateLabel('');
      setCreateScope('');
      setCreateBurnAfterMint(false);
      setNotice(
        created
          ? `Created vault wallet ${shortAddress(created.address)}.`
          : 'Created a new vault wallet.',
      );
      setTab('manage');
      await loadMe(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setCreating(false);
    }
  }

  async function importVaultWallet() {
    setImporting(true);
    setError(null);
    setNotice(null);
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
      const label = importLabel.trim();

      await apiFetch('/v1/wallets/import', {
        method: 'POST',
        body: JSON.stringify({
          token: intent.token,
          envelope,
          ...(label ? { label } : {}),
          chainScope: parseChainScope(importScope),
          burnAfterMint: importBurnAfterMint,
          ...(importBurnAfterMint ? { ephemeral: !importDeleteImmediately } : {}),
        }),
      });
      setImportKey('');
      setImportLabel('');
      setImportScope('');
      setImportBurnAfterMint(false);
      setImportDeleteImmediately(false);
      setNotice('Imported the wallet into your vault.');
      setTab('manage');
      await loadMe(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setImporting(false);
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
    setRotatingId(wallet.id);
    setError(null);
    setNotice(null);

    try {
      await apiFetch(`/v1/wallets/${encodeURIComponent(wallet.id)}/rotate`, {
        method: 'POST',
      });
      setNotice(`Rotated the encryption key for ${shortAddress(wallet.address)}.`);
      await loadMe(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRotatingId(null);
    }
  }

  function startEditing(wallet: WalletSummary) {
    setEditingId(wallet.id);
    setEditLabel(wallet.label ?? '');
    setEditScope((wallet.chainScope ?? []).join(', '));
    setEditBurnAfterMint(Boolean(wallet.burnAfterMint));
    setError(null);
    setNotice(null);
  }

  async function saveWalletEdit(wallet: WalletSummary) {
    setSavingEdit(true);
    setError(null);
    setNotice(null);

    try {
      const label = editLabel.trim();
      await apiFetch(`/v1/wallets/${encodeURIComponent(wallet.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          label: label ? label : null,
          chainScope: parseChainScope(editScope),
          burnAfterMint: editBurnAfterMint,
        }),
      });
      setEditingId(null);
      setNotice(`Updated ${label || shortAddress(wallet.address)}.`);
      await loadMe(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSavingEdit(false);
    }
  }

  async function deleteVaultWallet(wallet: WalletSummary) {
    const name = walletDisplayName(wallet);

    setDeletingId(wallet.id);
    setError(null);
    setNotice(null);

    try {
      await apiFetch(`/v1/wallets/${encodeURIComponent(wallet.id)}`, { method: 'DELETE' });
      if (editingId === wallet.id) setEditingId(null);
      setNotice(`Deleted ${name}.`);
      await loadMe(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setDeletingId(null);
    }
  }

  function requestConfirmation(action: PendingConfirmation) {
    setError(null);
    setNotice(null);
    setConfirmation(action);
  }

  function confirmPendingAction() {
    const pending = confirmation;
    if (!pending) return;
    setConfirmation(null);
    if (pending.kind === 'rotate') {
      void rotateVaultWallet(pending.wallet);
    } else {
      void deleteVaultWallet(pending.wallet);
    }
  }

  if (!mounted) {
    return (
      <section className="window" aria-busy="true" aria-label="Loading wallet console">
        <div className="window-bar">
          <span className="window-bar-dot" aria-hidden="true" />
          <span className="window-bar-dot" aria-hidden="true" />
          <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
          <span className="window-bar-title">Wallet console</span>
          {onClose ? <WindowCloseButton onClose={onClose} /> : null}
        </div>
        <div className="window-body grid gap-3">
          <span className="skeleton skeleton-title w-40" />
          <span className="skeleton skeleton-block w-full" />
          <span className="skeleton skeleton-line w-2/3" />
        </div>
      </section>
    );
  }

  const signingInBusy = signingIn || signing;
  const busy =
    signingInBusy ||
    disconnecting ||
    creating ||
    importing ||
    savingEdit ||
    exportingId !== null ||
    rotatingId !== null ||
    deletingId !== null;

  const displayName =
    me?.user.displayName ??
    (me?.wallets[0]?.address
      ? shortAddress(me.wallets[0].address)
      : sessionAddress
        ? shortAddress(sessionAddress)
        : 'Mintiny account');

  const connectionLabel = matchesSession
    ? 'Signed in'
    : isConnected
      ? me
        ? 'Switch account'
        : 'Ready to sign in'
      : 'Connect a wallet';

  return (
    <section className={`window${embedded ? '' : ' page-enter'}`} aria-label="Wallet console">
      <div className="window-bar">
        <span className="window-bar-dot" aria-hidden="true" />
        <span className="window-bar-dot" aria-hidden="true" />
        <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
        <span className="window-bar-title">Wallet console</span>
        <span className="window-bar-meta">
          {matchesSession ? 'SIGNED IN' : isConnected ? 'CONNECTED' : 'OFFLINE'}
        </span>
        {onClose ? <WindowCloseButton onClose={onClose} /> : null}
      </div>

      <div className="window-body">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow text-brand">Wallet</p>
            <h2 className="panel-title mt-1.5 text-[22px]">{connectionLabel}</h2>
          </div>
          <span
            className={`badge ${
              matchesSession
                ? 'badge-success'
                : isConnected
                  ? 'badge-warning'
                  : 'badge-muted'
            }`}
          >
            <span className="badge-dot" aria-hidden="true" />
            {matchesSession ? 'Session active' : isConnected ? 'Wallet linked' : 'Not connected'}
          </span>
        </div>

        {!isConnected ? (
          <div className="form-stack mt-5">
            <p className="body-copy text-sm">
              Use an injected wallet such as MetaMask, Rabby, or a browser wallet. Connecting never
              asks for a seed phrase or private key.
            </p>
            <button
              type="button"
              className="btn btn-primary btn-block btn-lg"
              disabled={connecting || connectors.length === 0}
              onClick={() => void handleConnect()}
            >
              {connecting ? 'Connecting…' : 'Connect injected wallet'}
            </button>
            {connectError ? (
              <Note tone="danger" role="alert">
                {connectError.message}
              </Note>
            ) : null}
          </div>
        ) : (
          <div className="form-stack mt-5">
            <div className="surface flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="m-0 font-mono text-sm font-semibold">
                  {address ? shortAddress(address) : 'Unknown'}
                </p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {chain?.name ?? 'Unknown network'}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() => void signOut()}
              >
                {disconnecting ? 'Disconnecting…' : 'Disconnect'}
              </button>
            </div>

            {matchesSession && me ? (
              <div className="surface flex flex-wrap items-center justify-between gap-3 border-dashed px-4 py-3">
                <div className="min-w-0">
                  <p className="data-label text-muted">Mintiny account</p>
                  <p className="mt-1 text-sm font-semibold">{displayName}</p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    {vaultWallets.length} vault wallet{vaultWallets.length === 1 ? '' : 's'}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm shrink-0"
                  disabled={busy}
                  onClick={() => void signOut()}
                >
                  {disconnecting ? 'Signing out…' : 'Sign out'}
                </button>
              </div>
            ) : (
              <div className="form-stack">
                {me && sessionAddress ? (
                  <p className="body-copy text-sm">
                    You are signed in as{' '}
                    <span className="font-mono font-semibold text-[var(--text)]">
                      {shortAddress(sessionAddress)}
                    </span>
                    . Sign in with{' '}
                    <span className="font-mono font-semibold text-[var(--text)]">
                      {shortAddress(connectedAddress ?? '')}
                    </span>{' '}
                    to switch accounts.
                  </p>
                ) : (
                  <p className="body-copy text-sm">
                    Sign a short message to prove you control this wallet. The signature cannot move
                    funds.
                  </p>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-block btn-lg"
                  disabled={busy || loading}
                  onClick={() => void signIn()}
                >
                  {signingInBusy
                    ? 'Waiting for signature…'
                    : loading
                      ? 'Checking session…'
                      : 'Sign in with Ethereum'}
                </button>
              </div>
            )}
          </div>
        )}

        {error ? (
          <Note tone="danger" role="alert" className="mt-4">
            {error}
          </Note>
        ) : null}
        {notice ? (
          <Note tone="success" role="status" className="mt-4">
            {notice}
          </Note>
        ) : null}

        {isConnected && me ? (
          <div className="mt-6 grid gap-3">
            <div className="flex items-center justify-between gap-3">
              <p className="data-label m-0">Vault wallets</p>
              <span className="panel-heading-meta">
                {vaultWallets.length} wallet{vaultWallets.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="surface overflow-hidden">
              <div className="border-b-2 border-[var(--border)] p-3">
                <div className="segmented segmented-block" role="tablist" aria-label="Wallet management">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'manage'}
                    className={tab === 'manage' ? 'is-active' : ''}
                    onClick={() => setTab('manage')}
                  >
                    Manage wallets
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'create'}
                    className={tab === 'create' ? 'is-active' : ''}
                    onClick={() => setTab('create')}
                  >
                    New vault wallet
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'import'}
                    className={tab === 'import' ? 'is-active' : ''}
                    onClick={() => setTab('import')}
                  >
                    Import wallet
                  </button>
                </div>
              </div>

              {tab === 'manage' ? (
                <div className="p-3 sm:p-4">
                  {vaultWallets.length === 0 ? (
                    <div className="empty-state">
                      <p className="empty-state-title">No vault wallets yet</p>
                      <p className="empty-state-copy">
                        Vault wallets are encrypted server-held wallets used for scheduled jobs and
                        mints.
                      </p>
                      <div className="mt-2 flex flex-wrap justify-center gap-2">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy}
                          onClick={() => setTab('create')}
                        >
                          New vault wallet
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busy}
                          onClick={() => setTab('import')}
                        >
                          Import wallet
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-3">
                      {vaultWallets.map((wallet) => {
                        const editing = editingId === wallet.id;
                        const chainScope = wallet.chainScope ?? [];
                        const walletActionBusy =
                          (exportingId !== null && exportingId !== wallet.id) ||
                          (rotatingId !== null && rotatingId !== wallet.id) ||
                          (deletingId !== null && deletingId !== wallet.id) ||
                          (savingEdit && editingId !== wallet.id);

                        return (
                          <article key={wallet.id} className="card p-4">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="m-0 text-sm font-bold">
                                    {wallet.label ?? 'Unlabeled vault wallet'}
                                  </p>
                                  <span className="badge badge-muted">
                                    {custodyLabel(wallet.custody)}
                                  </span>
                                  {wallet.burnAfterMint ? (
                                    <span className="badge badge-warning">Burns after mint</span>
                                  ) : null}
                                  {wallet.ephemeralExpiresAt ? (
                                    <span className="badge badge-warning">Auto-deletes soon</span>
                                  ) : null}
                                </div>
                                <p
                                  className="mt-1.5 break-all font-mono text-[11px] text-[var(--text-muted)]"
                                  title={wallet.address}
                                >
                                  {wallet.address}
                                </p>
                              </div>
                              <div className="flex shrink-0 flex-wrap items-center gap-1">
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={busy || walletActionBusy || editing}
                                  onClick={() => startEditing(wallet)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={busy || walletActionBusy}
                                  onClick={() => void exportVaultWallet(wallet)}
                                >
                                  {exportingId === wallet.id ? 'Signing…' : 'Export'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={busy || walletActionBusy}
                                  onClick={() => requestConfirmation({ kind: 'rotate', wallet })}
                                >
                                  {rotatingId === wallet.id ? 'Rotating…' : 'Rotate'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm text-[var(--danger)]"
                                  disabled={busy || walletActionBusy}
                                  onClick={() => requestConfirmation({ kind: 'delete', wallet })}
                                >
                                  {deletingId === wallet.id ? 'Deleting…' : 'Delete'}
                                </button>
                              </div>
                            </div>

                            <dl className="meta-grid mt-3 border-t-2 border-dashed border-[var(--border-soft)] pt-3">
                              <div>
                                <dt className="meta-label">Chains</dt>
                                <dd className="meta-value">
                                  {chainScope.length === 0
                                    ? 'All chains'
                                    : chainScope.map(chainLabel).join(', ')}
                                </dd>
                              </div>
                              <div>
                                <dt className="meta-label">Key version</dt>
                                <dd className="meta-value">{wallet.keyVersion ?? 1}</dd>
                              </div>
                              {wallet.ephemeralExpiresAt ? (
                                <div>
                                  <dt className="meta-label">Auto-deletes</dt>
                                  <dd className="meta-value">
                                    after {formatUtc(wallet.ephemeralExpiresAt)}
                                  </dd>
                                </div>
                              ) : null}
                              {wallet.lastUsedAt ? (
                                <div>
                                  <dt className="meta-label">Last used</dt>
                                  <dd className="meta-value">{formatUtc(wallet.lastUsedAt)}</dd>
                                </div>
                              ) : null}
                              {wallet.createdAt ? (
                                <div>
                                  <dt className="meta-label">Added</dt>
                                  <dd className="meta-value">{formatUtc(wallet.createdAt)}</dd>
                                </div>
                              ) : null}
                            </dl>

                            {editing ? (
                              <div className="surface mt-3 grid gap-3 border-dashed p-3">
                                <div className="field">
                                  <label
                                    htmlFor={`edit-label-${wallet.id}`}
                                    className="field-label"
                                  >
                                    Label
                                  </label>
                                  <input
                                    id={`edit-label-${wallet.id}`}
                                    className="input"
                                    placeholder="Optional label"
                                    value={editLabel}
                                    onChange={(event) => setEditLabel(event.target.value)}
                                  />
                                </div>
                                <div className="field">
                                  <label
                                    htmlFor={`edit-scope-${wallet.id}`}
                                    className="field-label"
                                  >
                                    Chain scope
                                  </label>
                                  <input
                                    id={`edit-scope-${wallet.id}`}
                                    className="input"
                                    placeholder="All chains (or e.g. base, ethereum)"
                                    value={editScope}
                                    onChange={(event) => setEditScope(event.target.value)}
                                  />
                                  <p className="field-hint">
                                    Comma-separated chain keys. Leave empty to allow every supported
                                    chain.
                                  </p>
                                </div>
                                <label className="check-row" htmlFor={`edit-burn-${wallet.id}`}>
                                  <input
                                    id={`edit-burn-${wallet.id}`}
                                    type="checkbox"
                                    checked={editBurnAfterMint}
                                    onChange={(event) => setEditBurnAfterMint(event.target.checked)}
                                  />
                                  <span className="font-semibold">Burn after mint</span>
                                </label>
                                {editBurnAfterMint ? (
                                  <p className="field-hint m-0">
                                    The wallet is removed from the vault after its next confirmed mint
                                    {wallet.ephemeral
                                      ? ' (ephemeral keys get a 24-hour grace period).'
                                      : '.'}{' '}
                                    Export the key first if you want to keep access.
                                  </p>
                                ) : null}
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={savingEdit}
                                    onClick={() => void saveWalletEdit(wallet)}
                                  >
                                    {savingEdit ? 'Saving…' : 'Save changes'}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    disabled={savingEdit}
                                    onClick={() => setEditingId(null)}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : tab === 'create' ? (
                <div className="p-4">
                  <p className="body-copy text-sm">
                    Create a new vault wallet for scheduled jobs and mints. Mintiny encrypts and
                    holds the key; you can export it at any time.
                  </p>

                  <div className="form-stack mt-4">
                    <div className="field">
                      <label htmlFor="create-label" className="field-label">
                        Label (optional)
                      </label>
                      <input
                        id="create-label"
                        className="input"
                        placeholder="e.g. Main vault"
                        value={createLabel}
                        onChange={(event) => setCreateLabel(event.target.value)}
                      />
                    </div>

                    <div className="field">
                      <label htmlFor="create-scope" className="field-label">
                        Chain scope (optional)
                      </label>
                      <input
                        id="create-scope"
                        className="input"
                        placeholder="All chains (or e.g. base, ethereum)"
                        value={createScope}
                        onChange={(event) => setCreateScope(event.target.value)}
                      />
                      <p className="field-hint">
                        Comma-separated chain keys. Leave empty to allow every supported chain.
                      </p>
                    </div>

                    <label className="check-row" htmlFor="create-burn-after-mint">
                      <input
                        id="create-burn-after-mint"
                        type="checkbox"
                        checked={createBurnAfterMint}
                        onChange={(event) => setCreateBurnAfterMint(event.target.checked)}
                      />
                      <span className="font-semibold">Burn after mint</span>
                    </label>
                    {createBurnAfterMint ? (
                      <p className="field-hint m-0">
                        Generated burn wallets are deleted immediately after their next confirmed
                        mint. Export the key first if you want to keep access.
                      </p>
                    ) : null}

                    <button
                      type="button"
                      className="btn btn-primary btn-block"
                      disabled={creating}
                      onClick={() => void createVaultWallet()}
                    >
                      {creating ? 'Creating…' : 'Create vault wallet'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-4">
                  <p className="body-copy text-sm">
                    Import an existing wallet to access its funds and Mintiny features.
                  </p>
                  <p className="field-hint mt-2">
                    Your browser encrypts the key before sending it; Mintiny only stores it
                    re-encrypted under its vault key. Seed phrases are validated and converted to
                    the first Ethereum account (m/44&apos;/60&apos;/0&apos;/0/0) locally and never
                    sent to Mintiny.
                  </p>

                  <div className="form-stack mt-4">
                    <div className="field">
                      <label htmlFor="import-key" className="field-label">
                        Private key or seed phrase
                      </label>
                      <textarea
                        id="import-key"
                        className="textarea h-24"
                        placeholder="Enter your private key or 12–24 word seed phrase"
                        value={importKey}
                        onChange={(event) => setImportKey(event.target.value)}
                      />
                    </div>

                    <div className="field">
                      <label htmlFor="import-label" className="field-label">
                        Label (optional)
                      </label>
                      <input
                        id="import-label"
                        className="input"
                        placeholder="e.g. Main wallet"
                        value={importLabel}
                        onChange={(event) => setImportLabel(event.target.value)}
                      />
                    </div>

                    <div className="field">
                      <label htmlFor="import-scope" className="field-label">
                        Chain scope (optional)
                      </label>
                      <input
                        id="import-scope"
                        className="input"
                        placeholder="All chains (or e.g. base, ethereum)"
                        value={importScope}
                        onChange={(event) => setImportScope(event.target.value)}
                      />
                      <p className="field-hint">
                        Comma-separated chain keys. Leave empty to allow every supported chain.
                      </p>
                    </div>

                    <label className="check-row" htmlFor="burn-after-mint">
                      <input
                        id="burn-after-mint"
                        type="checkbox"
                        checked={importBurnAfterMint}
                        onChange={(event) => setImportBurnAfterMint(event.target.checked)}
                      />
                      <span className="font-semibold">Burn after mint</span>
                    </label>
                    {importBurnAfterMint ? (
                      <>
                        <p className="field-hint m-0">
                          Export the key first if you want to keep access. Imported keys are kept for
                          24 hours after your last mint for receipts, then removed from the vault.
                        </p>
                        <label className="check-row" htmlFor="delete-immediately">
                          <input
                            id="delete-immediately"
                            type="checkbox"
                            checked={importDeleteImmediately}
                            onChange={(event) => setImportDeleteImmediately(event.target.checked)}
                          />
                          <span className="font-semibold">Delete immediately after mint</span>
                        </label>
                      </>
                    ) : null}

                    <button
                      type="button"
                      className="btn btn-primary btn-block"
                      disabled={importing}
                      onClick={() => void importVaultWallet()}
                    >
                      {importing ? 'Importing…' : 'Import wallet'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : null}

        <div className="mt-5 border-t-2 border-dashed border-[var(--border-soft)] pt-4 text-xs">
          <p className="m-0 text-[var(--text-muted)]">
            Session cookies are HttpOnly and host-only. In production they are Secure and
            SameSite=Lax.
          </p>
        </div>
      </div>

      <ConfirmDialog
        open={confirmation !== null}
        title={confirmation?.kind === 'delete' ? 'Delete vault wallet?' : 'Rotate encryption key?'}
        description={
          confirmation?.kind === 'delete'
            ? `Delete ${walletDisplayName(confirmation.wallet)} from your vault? Export the private key first if you still need it. Any scheduled jobs using this wallet may fail. This cannot be undone.`
            : confirmation
              ? `Mintiny will re-encrypt the stored key for ${shortAddress(confirmation.wallet.address)}. The wallet address and private key do not change.`
              : ''
        }
        confirmLabel={confirmation?.kind === 'delete' ? 'Delete wallet' : 'Rotate key'}
        tone={confirmation?.kind === 'delete' ? 'danger' : 'default'}
        onConfirm={confirmPendingAction}
        onCancel={() => setConfirmation(null)}
      />
    </section>
  );
}
