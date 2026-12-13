'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAccount, useSignMessage } from 'wagmi';
import { apiFetch } from '@/lib/api';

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

  const { address } = useAccount();
  const { signMessageAsync, isPending: signing } = useSignMessage();

  const check = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch<EligibilityResponse>(`/v1/drops/${dropId}/eligibility`, {
        method: 'POST',
        body: JSON.stringify({
          ...(stageId ? { stageId } : {}),
          ...(address ? { wallets: [address] } : {}),
        }),
      });
      setData(response);
    } catch (cause) {
      setError(errorMessage(cause));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [dropId, stageId, address]);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    setSession(null);

    if (address) {
      void apiFetch<OpenSeaSessionStatus>(
        `/v1/opensea/session?address=${encodeURIComponent(address)}`,
      )
        .then((status) => {
          if (!cancelled) setSession(status);
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
    };
  }, [dropId, stageId, address]);

  async function verifyOpenSea() {
    if (!address) {
      setError('Connect the wallet you use for this account before verifying with OpenSea');
      return;
    }

    setVerifying(true);
    setError(null);
    try {
      const challenge = await apiFetch<OpenSeaChallenge>('/v1/opensea/session/challenge', {
        method: 'POST',
        body: JSON.stringify({ address }),
      });

      if (challenge.message.address.toLowerCase() !== address.toLowerCase()) {
        throw new Error(
          `Switch your connected wallet to ${shortAddress(challenge.message.address)} before verifying with OpenSea`,
        );
      }

      const signature = await signMessageAsync({ message: challenge.text });
      const status = await apiFetch<OpenSeaSessionStatus>('/v1/opensea/session/verify', {
        method: 'POST',
        body: JSON.stringify({ address, message: challenge.message, signature }),
      });
      setSession(status);
      await check();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setVerifying(false);
    }
  }

  const busy = loading || verifying || signing;
  const sessionMatchesWallet = Boolean(
    address && session?.verified && session.address?.toLowerCase() === address.toLowerCase(),
  );
  const needsOpenSea = Boolean(
    data?.results.some(
      (item) =>
        (item.result === 'unknown' || item.result === 'entitlement_required') &&
        /OpenSea|authenticated eligibility|signed or GTD|entitled/i.test(item.reason),
    ),
  );

  return (
    <div className="border-line mt-4 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Eligibility</p>
          <p className="text-muted mt-1 text-xs">Check the signed-in wallet for this stage.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {sessionMatchesWallet ? (
            <span className="pill bg-success/15 text-success px-2 py-0.5 text-[11px]">
              OpenSea verified for {shortAddress(address!)}
            </span>
          ) : (
            <button
              className="btn btn-ghost px-3 py-2 text-xs"
              type="button"
              onClick={() => void verifyOpenSea()}
              disabled={busy}
            >
              {verifying || signing ? 'Waiting for signature…' : 'Verify with OpenSea'}
            </button>
          )}
          <button
            className="btn btn-secondary px-3 py-2 text-xs"
            type="button"
            onClick={() => void check()}
            disabled={busy}
          >
            {loading ? 'Checking…' : 'Check eligibility'}
          </button>
        </div>
      </div>

      {needsOpenSea && !sessionMatchesWallet ? (
        <p className="text-muted mt-3 text-xs">
          Signed and GTD stages use OpenSea&apos;s authenticated eligibility endpoint. Verify this
          connected wallet with OpenSea before checking its stage eligibility.
        </p>
      ) : null}

      {sessionMatchesWallet && session?.error ? (
        <p className="mt-3 text-sm text-danger">{session.error.message}</p>
      ) : null}
      {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}

      {data ? (
        <ul className="mt-3 grid gap-2">
          {data.results.map((item) => (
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
