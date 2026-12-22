'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useAccount, useSignMessage } from 'wagmi';
import { formatUnits } from 'viem';
import { toast } from 'sonner';
import { formatErrorMessage } from '@/lib/errors';
import { apiFetch } from '@/lib/api';
import { isSessionActiveForWallet, normalizeWallet } from '@/lib/opensea-session';
import type { StageStatus, StageView } from '@/lib/collections';
import { isPositiveWei } from '@/lib/prices';
import {
  qk,
  useEligibility,
  useMe,
  useOpenSeaSession,
  type EligibilityResult,
  type OpenSeaSessionStatus,
} from '@/lib/queries';
import { Countdown } from './countdown';
import { InfoTip } from './info-tip';
import { PriceValue } from './price-value';
import { Note, WarningHint } from './ui';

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

function errorMessage(cause: unknown): string {
  return formatErrorMessage(cause, 'Something went wrong. Please try again.');
}

/**
 * Stage timeline with wallet eligibility folded into each stage. The single
 * Check eligibility action in the timeline header verifies the wallet with
 * OpenSea when needed, then checks every stage.
 */
export function StageTimeline({ dropId, stages }: { dropId: string; stages: StageView[] }) {
  const [verifying, setVerifying] = useState(false);

  const queryClient = useQueryClient();
  const { address } = useAccount();
  const { signMessageAsync, isPending: signing } = useSignMessage();

  const activeWallet = normalizeWallet(address);
  const walletRef = useRef(activeWallet);
  useEffect(() => {
    walletRef.current = activeWallet;
    setVerifying(false);
  }, [activeWallet]);

  const { data: me = null } = useMe();
  const signedIn = Boolean(me);
  // Both OpenSea reads need the Mintiny session. Keeping them disabled while
  // signed out avoids 401 noise; signing in enables them and refetches.
  const sessionQuery = useOpenSeaSession(activeWallet, signedIn);
  const eligibilityQuery = useEligibility(dropId, activeWallet, signedIn);

  const session = sessionQuery.data ?? null;
  const data = eligibilityQuery.data ?? null;
  const loading = eligibilityQuery.isFetching || sessionQuery.isFetching;
  const error = eligibilityQuery.error ? errorMessage(eligibilityQuery.error) : null;

  const verifiedForActiveWallet = isSessionActiveForWallet(session, activeWallet);
  // Wallet-scoped keys normally guarantee this, but keep the guard so another
  // wallet's rows can never render under the connected wallet.
  const results = (data?.results ?? []).filter(
    (item) => normalizeWallet(item.wallet) === activeWallet,
  );
  const resultsByStage = new Map(results.map((item) => [item.stageId, item]));

  async function checkEligibility() {
    const wallet = activeWallet;
    if (!wallet) {
      toast.error('Connect a wallet', {
        description: 'Connect the wallet you use for this drop, then check eligibility.',
      });
      return;
    }

    // A verified wallet goes straight to the eligibility check. Otherwise the
    // same button first verifies the wallet with OpenSea, then checks.
    if (!verifiedForActiveWallet) {
      setVerifying(true);
      try {
        const challenge = await apiFetch<OpenSeaChallenge>('/v1/opensea/session/challenge', {
          method: 'POST',
          body: JSON.stringify({ address: wallet }),
        });
        if (walletRef.current !== wallet) return;

        if (normalizeWallet(challenge.message.address) !== wallet) {
          throw new Error(
            `Switch your connected wallet to ${shortAddress(challenge.message.address)}, then check eligibility again.`,
          );
        }

        const signature = await signMessageAsync({ message: challenge.text });
        if (walletRef.current !== wallet) return;

        const status = await apiFetch<OpenSeaSessionStatus>('/v1/opensea/session/verify', {
          method: 'POST',
          body: JSON.stringify({
            address: wallet,
            message: challenge.message,
            signature,
          }),
        });
        if (walletRef.current !== wallet) return;

        queryClient.setQueryData(qk.openSeaSession(wallet), status);
      } catch (cause) {
        if (walletRef.current === wallet) {
          toast.error('Could not verify wallet with OpenSea', {
            description: errorMessage(cause),
          });
        }
        return;
      } finally {
        if (walletRef.current === wallet) setVerifying(false);
      }
    }

    // Recheck every stage against the newly verified session (or the existing
    // one) so the badges update in place.
    const result = await eligibilityQuery.refetch();
    if (result.isError && walletRef.current === wallet) {
      toast.error('Could not check eligibility', {
        description: errorMessage(result.error),
      });
    }
  }

  const busy = loading || verifying || signing;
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
        <p className="tabular m-0 text-sm font-bold">
          {isPositiveWei(stage.priceWei) ? (
            <PriceValue
              wei={stage.priceWei}
              decimals={stage.currency.decimals ?? 18}
              symbol={stage.currency.symbol}
              label={formatPrice(stage)}
              detail={`Mint price for ${stage.label}.`}
            />
          ) : (
            formatPrice(stage)
          )}
        </p>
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
