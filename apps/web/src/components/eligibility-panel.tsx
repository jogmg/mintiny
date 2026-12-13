'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccount, useSignMessage } from 'wagmi';
import { apiFetch } from '@/lib/api';
import {
  isSessionActiveForWallet,
  normalizeWallet,
  WalletRequestEpoch,
  type WalletRequestToken,
} from '@/lib/opensea-session';

interface EligibilityResult {
  wallet: `0x${string}`;
  stageId: string;
  stage: string;
  result: 'eligible' | 'ineligible' | 'unknown' | 'entitlement_required';
  priceWei: string;
  maxMintable?: number;
  reason: string;
  confidence: 'on-chain' | 'authenticated' | 'inferred';
  publicFallback: boolean;
  checkedAt: string;
}

interface EligibilityResponse {
  dropId: string;
  wallets: number;
  results: EligibilityResult[];
}

interface OpenSeaChallenge {
  nonce: string;
  issuedAt: string;
  text: string;
  message: {
    domain: string;
    address: string;
    statement: string;
    uri: string;
    version: string;
    chainId: string;
    nonce: string;
    issuedAt: string;
    accountType: string;
  };
}

interface OpenSeaSessionStatus {
  verified: boolean;
  address: string;
  scopes?: string[];
  verifiedAt?: string;
  expiresAt?: string;
  error?: { code: string; message: string };
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Something went wrong';
}

export function EligibilityPanel({ dropId, stageId }: { dropId: string; stageId?: string }) {
  const [data, setData] = useState<EligibilityResponse | null>(null);
  const [session, setSession] = useState<OpenSeaSessionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const { address } = useAccount();
  const { signMessageAsync, isPending: signing } = useSignMessage();

  // Every wallet gets a fresh epoch. A response from a previous wallet (or an
  // older request for the same wallet) is stale and is dropped on arrival.
  const epoch = useRef(new WalletRequestEpoch());
  const activeWallet = normalizeWallet(address);

  const load = useCallback(
    async (wallet: string): Promise<void> => {
      const token = epoch.current.begin(wallet);
      setLoading(true);
      setError(null);

      // Status and eligibility are requested for the same wallet, so a
      // previously verified wallet restores its own label on reconnect while
      // an unverified one keeps the clickable button.
      const statusRequest = apiFetch<OpenSeaSessionStatus>(
        `/v1/opensea/session?address=${encodeURIComponent(wallet)}`,
      )
        .then((status) => {
          if (epoch.current.isCurrent(token, wallet)) setSession(status);
        })
        .catch(() => {
          if (epoch.current.isCurrent(token, wallet)) setSession(null);
        });

      try {
        const response = await apiFetch<EligibilityResponse>(`/v1/drops/${dropId}/eligibility`, {
          method: 'POST',
          body: JSON.stringify({
            ...(stageId ? { stageId } : {}),
            wallets: [wallet],
          }),
        });
        if (epoch.current.isCurrent(token, wallet)) setData(response);
      } catch (cause) {
        if (epoch.current.isCurrent(token, wallet)) {
          setData(null);
          setError(errorMessage(cause));
        }
      } finally {
        if (epoch.current.isCurrent(token, wallet)) setLoading(false);
      }

      await statusRequest;
    },
    [dropId, stageId],
  );

  useEffect(() => {
    // Clear the rendered state before any request resolves so the previous
    // wallet's verified label, results, and errors can never linger.
    setData(null);
    setSession(null);
    setError(null);
    setLoading(false);

    if (!activeWallet) {
      epoch.current.begin(null);
      return;
    }

    void load(activeWallet);
  }, [activeWallet, load, refreshNonce]);

  async function verifyOpenSea() {
    if (!activeWallet) {
      setError('Connect the wallet you use for this drop before verifying with OpenSea');
      return;
    }

    const token: WalletRequestToken = epoch.current.begin(activeWallet);
    setVerifying(true);
    setError(null);

    try {
      const challenge = await apiFetch<OpenSeaChallenge>('/v1/opensea/session/challenge', {
        method: 'POST',
        body: JSON.stringify({ address: activeWallet }),
      });
      if (!epoch.current.isCurrent(token, activeWallet)) return;

      if (normalizeWallet(challenge.message.address) !== activeWallet) {
        throw new Error(
          `Switch your connected wallet to ${shortAddress(challenge.message.address)} before verifying with OpenSea`,
        );
      }

      const signature = await signMessageAsync({ message: challenge.text });
      if (!epoch.current.isCurrent(token, activeWallet)) return;

      const status = await apiFetch<OpenSeaSessionStatus>('/v1/opensea/session/verify', {
        method: 'POST',
        body: JSON.stringify({
          address: activeWallet,
          message: challenge.message,
          signature,
        }),
      });
      if (!epoch.current.isCurrent(token, activeWallet)) return;

      setSession(status);
      // Re-check eligibility for the wallet that just verified. The effect
      // begins a new epoch, discarding any still-running pre-verification work.
      setRefreshNonce((value) => value + 1);
    } catch (cause) {
      if (epoch.current.isCurrent(token, activeWallet)) setError(errorMessage(cause));
    } finally {
      setVerifying(false);
    }
  }

  const busy = loading || verifying || signing;
  const verifiedForActiveWallet = isSessionActiveForWallet(session, activeWallet);
  // Never render another wallet's rows, even if a response slipped through.
  const results = (data?.results ?? []).filter(
    (item) => normalizeWallet(item.wallet) === activeWallet,
  );
  const needsOpenSea = results.some(
    (item) =>
      (item.result === 'unknown' || item.result === 'entitlement_required') &&
      /OpenSea|authenticated eligibility|signed or GTD|entitled/i.test(item.reason),
  );

  return (
    <div className="border-line mt-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Eligibility</p>
          <p className="text-muted mt-1 text-xs">Check the connected wallet for this stage.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {verifiedForActiveWallet ? (
            <span className="pill bg-success/15 text-success px-2 py-0.5 text-[11px]">
              OpenSea verified for {shortAddress(activeWallet!)}
            </span>
          ) : (
            <button
              className="btn btn-ghost px-3 py-2 text-xs"
              type="button"
              onClick={() => void verifyOpenSea()}
              disabled={!activeWallet || busy}
            >
              {verifying || signing ? 'Waiting for signature…' : 'Verify with OpenSea'}
            </button>
          )}
          <button
            className="btn btn-secondary px-3 py-2 text-xs"
            type="button"
            onClick={() => setRefreshNonce((value) => value + 1)}
            disabled={!activeWallet || busy}
          >
            {loading ? 'Checking…' : 'Check eligibility'}
          </button>
        </div>
      </div>

      {!activeWallet ? (
        <p className="text-muted mt-3 text-xs">Connect a wallet to check this drop.</p>
      ) : null}

      {needsOpenSea && !verifiedForActiveWallet ? (
        <p className="text-muted mt-3 text-xs">
          Signed and GTD stages use OpenSea&apos;s authenticated eligibility endpoint. Verify this
          connected wallet with OpenSea before checking its stage eligibility.
        </p>
      ) : null}

      {session?.error && !verifiedForActiveWallet ? (
        <p className="mt-3 text-sm text-danger">{session.error.message}</p>
      ) : null}
      {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}

      {results.length ? (
        <ul className="mt-3 grid gap-2">
          {results.map((item) => (
            <li key={`${item.wallet}:${item.stageId}`} className="bg-surface-muted rounded-lg p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold capitalize">{item.stage}</span>
                <span className={`pill px-2 py-0.5 text-[11px] ${resultClass(item.result)}`}>
                  {item.result === 'entitlement_required' ? 'entitlement required' : item.result}
                </span>
              </div>
              <p className="text-muted mt-1 text-xs">{item.reason}</p>
              <p className="text-muted mt-1 text-[11px]">
                {item.confidence} ·{' '}
                {item.publicFallback ? 'public fallback exists' : 'no public fallback'}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function resultClass(result: EligibilityResult['result']): string {
  if (result === 'eligible') return 'bg-success/15 text-success';
  if (result === 'ineligible') return 'bg-danger/15 text-danger';
  if (result === 'entitlement_required') return 'bg-warning/15 text-warning';
  return 'bg-warning/15 text-warning';
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
