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
import { Note } from './ui';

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
  return cause instanceof Error ? cause.message : 'Something went wrong. Please try again.';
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
      setError('Connect the wallet you use for this drop, then verify it with OpenSea.');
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
          `Switch your connected wallet to ${shortAddress(challenge.message.address)}, then verify with OpenSea again.`,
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
    <div className="surface mt-5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="panel-heading-title">Eligibility</p>
          <p className="m-0 mt-1 text-xs text-[var(--text-muted)]">
            Check the connected wallet for this stage.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {verifiedForActiveWallet ? (
            <span className="badge badge-success">
              OpenSea verified for {shortAddress(activeWallet!)}
            </span>
          ) : (
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={() => void verifyOpenSea()}
              disabled={!activeWallet || busy}
            >
              {verifying || signing ? 'Waiting for signature…' : 'Verify with OpenSea'}
            </button>
          )}
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            onClick={() => setRefreshNonce((value) => value + 1)}
            disabled={!activeWallet || busy}
          >
            {loading ? 'Checking…' : 'Check eligibility'}
          </button>
        </div>
      </div>

      {!activeWallet ? (
        <Note tone="muted" className="mt-3">
          Connect a wallet to check eligibility for this drop.
        </Note>
      ) : null}

      {needsOpenSea && !verifiedForActiveWallet ? (
        <Note tone="muted" className="mt-3">
          Some stages need a quick OpenSea check to see whether this wallet is on the list. Verify
          the connected wallet with OpenSea, then check eligibility again.
        </Note>
      ) : null}

      {session?.error && !verifiedForActiveWallet ? (
        <Note tone="danger" role="alert" className="mt-3">
          {session.error.message}
        </Note>
      ) : null}
      {error ? (
        <Note tone="danger" role="alert" className="mt-3">
          {error}
        </Note>
      ) : null}

      {results.length ? (
        <ul className="m-0 mt-3 grid list-none gap-2 p-0">
          {results.map((item) => (
            <li
              key={`${item.wallet}:${item.stageId}`}
              className="border-2 border-[var(--border-soft)] bg-[var(--surface)] p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold capitalize">{item.stage}</span>
                <span className={`badge ${resultClass(item.result)}`}>
                  {resultLabel(item.result)}
                </span>
              </div>
              <p className="m-0 mt-1.5 text-[13px] leading-relaxed text-[var(--text-muted)]">
                {item.reason}
              </p>
              <p className="m-0 mt-1.5 font-mono text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
                {confidenceLabel(item.confidence)} ·{' '}
                {item.publicFallback ? 'public mint also available' : 'no public mint'}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function resultClass(result: EligibilityResult['result']): string {
  if (result === 'eligible') return 'badge-success';
  if (result === 'ineligible') return 'badge-danger';
  if (result === 'entitlement_required') return 'badge-warning';
  return 'badge-warning';
}

function resultLabel(result: EligibilityResult['result']): string {
  switch (result) {
    case 'eligible':
      return 'Eligible';
    case 'ineligible':
      return 'Not eligible';
    case 'entitlement_required':
      return 'Needs OpenSea verification';
    case 'unknown':
      return 'Needs review';
    default:
      return result;
  }
}

function confidenceLabel(confidence: EligibilityResult['confidence']): string {
  switch (confidence) {
    case 'on-chain':
      return 'Checked on-chain';
    case 'authenticated':
      return 'Checked with OpenSea';
    case 'inferred':
      return 'Estimated';
    default:
      return confidence;
  }
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
