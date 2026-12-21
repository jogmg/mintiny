'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccount, useSignMessage } from 'wagmi';
import { formatUnits } from 'viem';
import { apiFetch } from '@/lib/api';
import {
  isSessionActiveForWallet,
  normalizeWallet,
  WalletRequestEpoch,
  type WalletRequestToken,
} from '@/lib/opensea-session';
import type { StageStatus, StageView } from '@/lib/collections';
import { Countdown } from './countdown';
import { InfoTip } from './info-tip';
import { Note, WarningHint } from './ui';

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

/**
 * Stage timeline with wallet eligibility folded into each stage. The single
 * Check eligibility action in the timeline header verifies the wallet with
 * OpenSea when needed, then checks every stage.
 */
export function StageTimeline({ dropId, stages }: { dropId: string; stages: StageView[] }) {
  const [data, setData] = useState<EligibilityResponse | null>(null);
  const [session, setSession] = useState<OpenSeaSessionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);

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

      try {
        // Status and eligibility are requested for the same wallet, so a
        // previously verified wallet restores its own label while an
        // unverified one can be verified from the check button.
        const [statusResult, eligibilityResult] = await Promise.allSettled([
          apiFetch<OpenSeaSessionStatus>(
            `/v1/opensea/session?address=${encodeURIComponent(wallet)}`,
          ),
          apiFetch<EligibilityResponse>(`/v1/drops/${dropId}/eligibility`, {
            method: 'POST',
            body: JSON.stringify({ wallets: [wallet] }),
          }),
        ]);

        if (!epoch.current.isCurrent(token, wallet)) return;

        setSession(statusResult.status === 'fulfilled' ? statusResult.value : null);

        if (eligibilityResult.status === 'fulfilled') {
          setData(eligibilityResult.value);
        } else {
          setData(null);
          setError(errorMessage(eligibilityResult.reason));
        }
      } finally {
        if (epoch.current.isCurrent(token, wallet)) setLoading(false);
      }
    },
    [dropId],
  );

  useEffect(() => {
    // Clear the rendered state before any request resolves so the previous
    // wallet's verified label, results, and errors can never linger.
    setData(null);
    setSession(null);
    setError(null);
    setLoading(false);
    setVerifying(false);

    if (!activeWallet) {
      epoch.current.begin(null);
      return;
    }

    void load(activeWallet);
  }, [activeWallet, load]);

  async function checkEligibility() {
    if (!activeWallet) {
      setError('Connect the wallet you use for this drop, then check eligibility.');
      return;
    }

    setError(null);

    // A verified wallet goes straight to the eligibility check. Otherwise the
    // same button first verifies the wallet with OpenSea, then checks.
    if (!verifiedForActiveWallet) {
      const token: WalletRequestToken = epoch.current.begin(activeWallet);
      setVerifying(true);

      try {
        const challenge = await apiFetch<OpenSeaChallenge>('/v1/opensea/session/challenge', {
          method: 'POST',
          body: JSON.stringify({ address: activeWallet }),
        });
        if (!epoch.current.isCurrent(token, activeWallet)) return;

        if (normalizeWallet(challenge.message.address) !== activeWallet) {
          throw new Error(
            `Switch your connected wallet to ${shortAddress(challenge.message.address)}, then check eligibility again.`,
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
      } catch (cause) {
        if (epoch.current.isCurrent(token, activeWallet)) setError(errorMessage(cause));
        return;
      } finally {
        if (epoch.current.isCurrent(token, activeWallet)) setVerifying(false);
      }
    }

    await load(activeWallet);
  }

  const busy = loading || verifying || signing;
  const verifiedForActiveWallet = isSessionActiveForWallet(session, activeWallet);
  // Never render another wallet's rows, even if a response slipped through.
  const results = (data?.results ?? []).filter(
    (item) => normalizeWallet(item.wallet) === activeWallet,
  );
  const resultsByStage = new Map(results.map((item) => [item.stageId, item]));
  const buttonLabel = signing
    ? 'Confirm in wallet…'
    : verifying
      ? 'Verifying…'
      : loading
        ? 'Checking…'
        : 'Check eligibility';

  return (
    <div>
      <div className="flex items-start justify-between gap-3 border-b-2 border-dashed border-[var(--border-soft)] pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="panel-heading-title">Wallet eligibility</p>
            <InfoTip label="About OpenSea eligibility checks">
              <p>
                Some stages need an OpenSea check. Check eligibility will verify this wallet with
                OpenSea first, then check every stage.
              </p>
            </InfoTip>
          </div>
          <p className="m-0 mt-1 text-xs text-[var(--text-muted)]">
            Check the connected wallet against every stage below.
          </p>
        </div>
        <button
          className="btn btn-secondary btn-sm shrink-0"
          type="button"
          onClick={() => void checkEligibility()}
          disabled={!activeWallet || busy}
        >
          {buttonLabel}
        </button>
      </div>

      {!activeWallet ? (
        <Note tone="muted" className="mt-3">
          Connect a wallet to check eligibility for this drop.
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

      <ol className="m-0 mt-3 list-none p-0">
        {stages.map((stage) => (
          <StageRow
            key={stage.id}
            stage={stage}
            eligibility={resultsByStage.get(stage.id)}
            checking={loading && Boolean(activeWallet)}
          />
        ))}
      </ol>
    </div>
  );
}

function StageRow({
  stage,
  eligibility,
  checking,
}: {
  stage: StageView;
  eligibility?: EligibilityResult;
  checking: boolean;
}) {
  const reason = eligibility ? displayReason(eligibility) : null;

  return (
    <li className="stage-row">
      <div className="stage-row-main">
        <div className="stage-row-head">
          <span className="stage-row-title">{stage.label}</span>
          <span className={`badge ${stageBadgeClass(stage.status)}`}>{stage.status}</span>
          <span className="badge badge-muted">{stage.type}</span>
          {eligibility ? (
            <span
              className={`badge ${resultClass(eligibility.result)}`}
              title={reason ?? undefined}
            >
              {resultLabel(eligibility.result)}
            </span>
          ) : checking ? (
            <span className="badge badge-muted">Checking eligibility…</span>
          ) : null}
        </div>
        <div className="mt-1 grid gap-0.5 font-mono text-[10.5px] leading-relaxed break-words text-[var(--text-muted)]">
          {stageMetaLines(stage).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </div>
        {stage.status === 'upcoming' && stage.startTime ? (
          <p className="status-line mt-2 text-brand">
            Opens in <Countdown targetSeconds={stage.startTime} />
          </p>
        ) : null}
        {reason ? (
          <div className="mt-2 max-w-prose">
            <WarningHint className="break-words">{reason}</WarningHint>
          </div>
        ) : null}
      </div>

      <div className="stage-row-price">
        <p className="tabular m-0 text-sm font-bold">{formatPrice(stage)}</p>
        {stage.maxPerWallet ? (
          <p className="m-0 mt-1 font-mono text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
            Max {stage.maxPerWallet} per wallet
          </p>
        ) : null}
      </div>
    </li>
  );
}

function stageBadgeClass(status: StageStatus): string {
  switch (status) {
    case 'live':
      return 'badge-live';
    case 'upcoming':
      return 'badge-upcoming';
    case 'ended':
      return 'badge-muted';
    default:
      return 'badge-warning';
  }
}

function formatPrice(stage: StageView): string {
  try {
    const value = BigInt(stage.priceWei || '0');
    if (value === 0n) return 'FREE';

    const amount = formatUnits(value, stage.currency.decimals ?? 18);
    const trimmed = amount.includes('.') ? amount.replace(/\.?0+$/, '') : amount;
    return `${trimmed} ${stage.currency.symbol}`;
  } catch {
    return 'Price unavailable';
  }
}

function stageMetaLines(stage: StageView): string[] {
  const lines: string[] = [];

  if (stage.startTime) lines.push(`Opens: ${formatTime(stage.startTime)}`);
  if (stage.endTime) lines.push(`Closes: ${formatTime(stage.endTime)}`);
  if (stage.supply) lines.push(`Supply: ${stage.supply}`);
  if (lines.length === 0) lines.push('No published time window');

  return lines;
}

/**
 * The single Check eligibility button now handles OpenSea verification, so the
 * old per-stage instruction to verify with OpenSea first is redundant. The
 * public stage explanation is also redundant with the stage type and result
 * badges. Other reasons (allowlist membership, lookup failures, etc.) remain.
 */
function displayReason(eligibility: EligibilityResult): string | null {
  const reason = eligibility.reason.trim();
  if (!reason) return null;
  if (/^Verify this wallet with OpenSea before checking signed or GTD eligibility/i.test(reason)) {
    return null;
  }
  if (/^Public mint stage$/i.test(reason)) return null;
  return reason;
}

function formatTime(unixSeconds: number): string {
  return `${new Date(unixSeconds * 1_000).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  })} UTC`;
}

function resultClass(result: EligibilityResult['result']): string {
  if (result === 'eligible') return 'badge-success';
  if (result === 'ineligible') return 'badge-danger';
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
      return 'Could not verify';
    default:
      return result;
  }
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
