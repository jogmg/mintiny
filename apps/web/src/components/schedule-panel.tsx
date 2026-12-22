'use client';

import { ConnectWalletButton } from '@/components/connect-wallet';
import { Countdown } from '@/components/countdown';
import { InfoTip } from '@/components/info-tip';
import { PriceValue } from '@/components/price-value';
import { Loader, Note, WarningHint } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import type { StageView } from '@/lib/collections';
import {
  formatCompactAmount,
  formatGweiAmount,
  formatTokenAmount,
  SCHEDULE_GAS_OPTIONS,
  totalGasWei,
  type ScheduleGasPreset,
} from '@/lib/prices';
import { useChainGas, useMe, type WalletSummary } from '@/lib/queries';
import {
  formatWhen,
  fundingStatusClass,
  fundingStatusLabel,
  jobDeadline,
  targetLabel,
  windowLabel,
  type JobFundingView,
  type JobMode,
  type JobView,
} from '@/lib/jobs';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { formatUnits, parseUnits } from 'viem';

type ProtectionMode = 'auto' | 'free' | 'off';
type LoadStatus = 'loading' | 'ready' | 'signed-out';

interface MintEstimate {
  label: string;
  wei: bigint;
  decimals: number;
  symbol: string;
}

const WATCH_WINDOWS = [60, 300, 600, 900, 1_800, 3_600];
/** Fallback gas limit when the stage is not open enough to simulate exactly. */
const TYPICAL_MINT_GAS_UNITS = 150_000n;

function isVaultWallet(wallet: WalletSummary): boolean {
  return wallet.custody === 'generated' || wallet.custody === 'imported';
}

function eligibleForChain(wallet: WalletSummary, chain: string): boolean {
  if (!isVaultWallet(wallet)) return false;
  const scope = wallet.chainScope ?? [];
  return scope.length === 0 || scope.includes(chain);
}

function toLocalInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function defaultRunAt(stage?: StageView): string {
  if (stage?.startTime) {
    const at = new Date(stage.startTime * 1_000);
    if (at.getTime() > Date.now() + 60_000) return toLocalInput(at);
  }
  return toLocalInput(new Date(Date.now() + 10 * 60_000));
}

function idempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Build the protection payload for a job or a funding preview. Returns `null`
 * when the user typed a max price that is not a positive amount.
 */
function resolveProtection(
  protection: ProtectionMode,
  maxPrice: string,
  decimals: number,
): Record<string, unknown> | null {
  if (protection !== 'auto' || !maxPrice.trim()) return { mode: protection };
  try {
    const wei = parseUnits(maxPrice.trim(), decimals);
    if (wei <= 0n) return null;
    return { mode: 'max-unit', maxUnitWei: wei.toString() };
  } catch {
    return null;
  }
}

/**
 * Create a scheduled (`at`) or watch-on-open (`open`) job for the selected
 * stage. Scheduling runs server-side, so only vault-custodied wallets are
 * offered; external wallets remain limited to mint-now.
 */
export function SchedulePanel({
  collectionChain,
  stages,
}: {
  collectionChain: string;
  stages: StageView[];
}) {
  const { data: me = null, isPending: meLoading } = useMe();
  const { data: chainGas } = useChainGas(collectionChain);
  const router = useRouter();
  const status: LoadStatus = meLoading ? 'loading' : me ? 'ready' : 'signed-out';
  const [stageId, setStageId] = useState(stages[0]?.id ?? '');
  const [mode, setMode] = useState<JobMode>('open');
  // The datetime-local value depends on the viewer's timezone, so fill it in
  // after mount to keep server and client markup identical.
  const [runAt, setRunAt] = useState('');
  const [watchWindowSec, setWatchWindowSec] = useState(600);
  const [selectedWalletIds, setSelectedWalletIds] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [protection, setProtection] = useState<ProtectionMode>('auto');
  const [maxPrice, setMaxPrice] = useState('');
  const [gasPreset, setGasPreset] = useState<ScheduleGasPreset>('standard');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [funding, setFunding] = useState<JobFundingView | null>(null);
  const [fundingState, setFundingState] = useState<'idle' | 'checking' | 'ready' | 'error'>('idle');
  const [requireFunded, setRequireFunded] = useState(false);

  const selectedStage = stages.find((stage) => stage.id === stageId) ?? stages[0];

  useEffect(() => {
    const stage = stages.find((item) => item.id === stageId) ?? stages[0];
    setMode('open');
    setRunAt(defaultRunAt(stage));
    setError(null);
  }, [stageId, stages]);

  const eligibleWallets = useMemo(
    () => (me?.wallets ?? []).filter((wallet) => eligibleForChain(wallet, collectionChain)),
    [me, collectionChain],
  );

  // Seed the default vault wallet and keep the selection valid when the
  // shared account query refreshes (for example right after sign-in).
  useEffect(() => {
    setSelectedWalletIds((current) => {
      const valid = current.filter((id) => eligibleWallets.some((wallet) => wallet.id === id));
      if (valid.length > 0) return valid;
      return eligibleWallets[0] ? [eligibleWallets[0].id] : [];
    });
  }, [eligibleWallets]);

  const estimate = useMemo<MintEstimate | null>(() => {
    if (!selectedStage) return null;
    try {
      const total =
        BigInt(selectedStage.priceWei || '0') *
        BigInt(Math.max(1, quantity)) *
        BigInt(Math.max(1, selectedWalletIds.length));
      const decimals = selectedStage.currency.decimals ?? 18;
      const symbol = selectedStage.currency.symbol;
      return {
        wei: total,
        decimals,
        symbol,
        label: total === 0n ? 'Free' : formatTokenAmount(total, decimals, symbol),
      };
    } catch {
      return null;
    }
  }, [selectedStage, quantity, selectedWalletIds.length]);

  const selectedGasOption = SCHEDULE_GAS_OPTIONS.find((option) => option.value === gasPreset);
  const gasPresetLabel = selectedGasOption?.label ?? 'Standard';
  const gasEstimateWei = funding?.gasKnown ? totalGasWei(funding.wallets) : undefined;
  const selectedPresetFeeWei = (() => {
    const feeWei = chainGas?.presets?.[selectedGasOption?.api ?? 'standard']?.feePerGasWei;
    if (!feeWei) return undefined;
    try {
      return BigInt(feeWei);
    } catch {
      return undefined;
    }
  })();
  // Prefer the exact funding-preview estimate; otherwise approximate from the
  // live chain gas preset so the field still shows a native token cost before
  // the stage is simulatable.
  const fallbackGasWei =
    selectedPresetFeeWei !== undefined
      ? selectedPresetFeeWei *
        TYPICAL_MINT_GAS_UNITS *
        BigInt(Math.max(1, selectedWalletIds.length))
      : undefined;
  const displayedGasWei = gasEstimateWei ?? fallbackGasWei;
  const displayedGasSymbol = funding?.symbol ?? chainGas?.symbol;
  const displayedGasDecimals = funding?.decimals ?? chainGas?.decimals;

  // Ask the engine whether the selected wallets can pay before the job is
  // queued. The read is advisory, so a failed check never blocks scheduling.
  const fundingStageId = selectedStage?.id ?? '';
  const fundingDecimals = selectedStage?.currency.decimals ?? 18;
  useEffect(() => {
    if (!fundingStageId || selectedWalletIds.length === 0) {
      setFunding(null);
      setFundingState('idle');
      return;
    }
    const protectionPayload = resolveProtection(protection, maxPrice, fundingDecimals);
    if (!protectionPayload) {
      setFunding(null);
      setFundingState('error');
      return;
    }

    let active = true;
    setFunding(null);
    setFundingState('checking');
    const timer = window.setTimeout(() => {
      void apiFetch<JobFundingView>('/v1/jobs/funding', {
        method: 'POST',
        body: JSON.stringify({
          stageId: fundingStageId,
          walletIds: selectedWalletIds,
          quantity,
          gasPreset,
          protection: protectionPayload,
        }),
      })
        .then((result) => {
          if (!active) return;
          setFunding(result);
          setFundingState('ready');
        })
        .catch(() => {
          if (!active) return;
          setFunding(null);
          setFundingState('error');
        });
    }, 500);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    fundingStageId,
    fundingDecimals,
    selectedWalletIds,
    quantity,
    gasPreset,
    protection,
    maxPrice,
  ]);

  function toggleWallet(walletId: string) {
    setSelectedWalletIds((current) => {
      if (current.includes(walletId)) return current.filter((id) => id !== walletId);
      if (current.length >= 50) return current;
      return [...current, walletId];
    });
  }

  function selectAllWallets() {
    setSelectedWalletIds(eligibleWallets.slice(0, 50).map((wallet) => wallet.id));
  }

  function clearWallets() {
    setSelectedWalletIds([]);
  }

  function changeMode(next: JobMode) {
    setMode(next);
    setError(null);
  }

  async function createJob() {
    if (!selectedStage) return;
    const walletIds = selectedWalletIds;
    if (walletIds.length === 0) {
      setError('Select at least one vault wallet.');
      return;
    }

    const protectionPayload = resolveProtection(
      protection,
      maxPrice,
      selectedStage.currency.decimals ?? 18,
    );
    if (!protectionPayload) {
      setError('Enter a valid maximum price, or leave it blank to auto-lock.');
      return;
    }

    let runAtIso: string | undefined;
    if (mode === 'at') {
      const date = new Date(runAt);
      if (Number.isNaN(date.getTime())) {
        setError('Choose a valid run time.');
        return;
      }
      if (date.getTime() < Date.now() - 2_000) {
        setError('The run time must be in the future.');
        return;
      }
      if (date.getTime() > Date.now() + 30 * 24 * 60 * 60_000) {
        setError('Scheduled mints must run within 30 days.');
        return;
      }
      runAtIso = date.toISOString();
    }

    setBusy(true);
    setError(null);
    try {
      const job = await apiFetch<JobView>('/v1/jobs', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          stageId: selectedStage.id,
          walletIds,
          quantity,
          protection: protectionPayload,
          gasPreset,
          idempotencyKey: idempotencyKey(),
          ...(runAtIso ? { runAt: runAtIso } : {}),
          ...(mode === 'open' ? { watchWindowSec } : {}),
          ...(requireFunded ? { requireFunded: true } : {}),
        }),
      });
      toast.success('Mint scheduled', {
        description: (
          <>
            <span className="block font-bold text-[var(--text)]">{targetLabel(job.target)}</span>
            <span className="mt-0.5 block font-mono text-[10.5px] text-[var(--text-muted)]">
              {job.quantity} × {job.walletIds.length} wallet
              {job.walletIds.length === 1 ? '' : 's'} ·{' '}
              {job.mode === 'open'
                ? `Watching until ${formatWhen(jobDeadline(job))} (${windowLabel(job.watchWindowSec)})`
                : `Runs ${formatWhen(job.runAt)}`}
            </span>
          </>
        ),
        action: {
          label: 'Open mint',
          onClick: () => router.push(`/app/jobs/${encodeURIComponent(job.id)}`),
        },
        duration: 8000,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not schedule the mint');
    } finally {
      setBusy(false);
    }
  }

  if (status === 'loading') {
    return (
      <div>
        <div className="panel-heading">
          <h2 className="panel-heading-title">Schedule a mint</h2>
          <span className="panel-heading-meta">Loading</span>
        </div>
        <div className="grid gap-2" aria-busy="true">
          <span className="skeleton skeleton-title w-2/3" />
          <span className="skeleton skeleton-block" />
          <span className="skeleton skeleton-line w-1/2" />
        </div>
        <p className="field-hint mt-3">Checking your session and vault wallets…</p>
      </div>
    );
  }

  if (status === 'signed-out') {
    return (
      <div className="empty-state">
        <p className="empty-state-title">Schedule a mint</p>
        <p className="empty-state-copy">
          Sign in before scheduling. Scheduled mints run server-side with a vault wallet; the
          browser does not need to stay open.
        </p>
        <ConnectWalletButton className="btn btn-primary mt-1">
          Connect and sign in
        </ConnectWalletButton>
      </div>
    );
  }

  if (stages.length === 0) {
    return (
      <div className="empty-state">
        <p className="empty-state-title">Schedule a mint</p>
        <p className="empty-state-copy">No schedulable stage is available for this drop.</p>
      </div>
    );
  }

  if (eligibleWallets.length === 0) {
    return (
      <div className="empty-state">
        <p className="empty-state-title">Vault wallet required on {collectionChain}</p>
        <p className="empty-state-copy">
          Scheduling requires a vault wallet on {collectionChain}. External wallets can only mint
          while you confirm in the browser.
        </p>
        <ConnectWalletButton className="btn btn-primary mt-1">Generate wallet</ConnectWalletButton>
      </div>
    );
  }

  return (
    <div>
      <div className="panel-heading">
        <h2 className="panel-heading-title">Schedule a mint</h2>
        <span className="panel-heading-meta">Quote → schedule</span>
      </div>
      <p className="body-copy text-[13px]">
        Pick a stage and the wallets you want to mint with, then choose when Mintiny should start.
        It runs automatically in the background, so you don&apos;t need to keep this page open.
      </p>

      <div className="form-stack mt-4">
        <div className="field">
          <label className="field-label" htmlFor="schedule-stage">
            Stage
          </label>
          <select
            id="schedule-stage"
            className="select"
            value={selectedStage?.id ?? ''}
            onChange={(event) => setStageId(event.target.value)}
          >
            {stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.label} · {stage.status}
              </option>
            ))}
          </select>
        </div>

        <div>
          <div className="mb-1.5 flex items-center gap-1">
            <p className="field-label m-0">When</p>
            <InfoTip label="About timing">
              {mode === 'open' ? (
                <>
                  {selectedStage?.status !== 'upcoming' ? (
                    <p>This drop is already open, so Mintiny starts watching right away.</p>
                  ) : null}
                  <p>Mintiny watches the drop for you and tries to mint as soon as it opens.</p>
                </>
              ) : (
                <p>
                  Mintiny runs the mint once at the time you choose, as long as the drop is still
                  open.
                </p>
              )}
            </InfoTip>
          </div>
          <div className="segmented segmented-block" role="group">
            <button
              type="button"
              className={mode === 'open' ? 'is-active' : ''}
              aria-pressed={mode === 'open'}
              onClick={() => changeMode('open')}
            >
              The moment it opens
            </button>
            <button
              type="button"
              className={mode === 'at' ? 'is-active' : ''}
              aria-pressed={mode === 'at'}
              onClick={() => changeMode('at')}
            >
              At a set time
            </button>
          </div>

          {mode === 'open' ? (
            <div className="mt-3 grid gap-3">
              {selectedStage?.status === 'upcoming' && selectedStage.startTime ? (
                <p className="field-hint m-0">
                  Opens in <Countdown targetSeconds={selectedStage.startTime} />.
                </p>
              ) : null}
              <div className="field">
                <div className="flex items-center gap-1">
                  <label className="field-label" htmlFor="schedule-watch-window">
                    Watch window
                  </label>
                  <InfoTip label="About the watch window">
                    <p>
                      How long Mintiny keeps trying to mint after the drop opens. If it can&apos;t
                      mint within this window, the attempt stops.
                    </p>
                  </InfoTip>
                </div>
                <select
                  id="schedule-watch-window"
                  className="select"
                  value={watchWindowSec}
                  onChange={(event) => {
                    setWatchWindowSec(Number(event.target.value));
                  }}
                >
                  {WATCH_WINDOWS.map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {windowLabel(seconds)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="field mt-3">
              <div className="flex items-center gap-1">
                <label className="field-label" htmlFor="schedule-run-at">
                  Run at (your local time)
                </label>
                <InfoTip label="About the run time">
                  <p>
                    Mintiny gets ready about a minute before and runs the mint at the time you
                    choose. You can pick any time in the next 30 days.
                  </p>
                </InfoTip>
              </div>
              <input
                id="schedule-run-at"
                className="input"
                type="datetime-local"
                value={runAt}
                onChange={(event) => {
                  setRunAt(event.target.value);
                }}
              />
            </div>
          )}
        </div>

        <fieldset className="m-0 border-0 p-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <legend className="field-label">
              Vault wallets ({selectedWalletIds.length}/{eligibleWallets.length})
            </legend>
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="text-link cursor-pointer border-0 bg-transparent p-0 font-mono text-[10px] tracking-[0.06em] uppercase"
                onClick={selectAllWallets}
              >
                Select all
              </button>
              <button
                type="button"
                className="cursor-pointer border-0 bg-transparent p-0 font-mono text-[10px] font-semibold tracking-[0.06em] text-[var(--text-muted)] uppercase underline decoration-2 underline-offset-[3px] hover:text-[var(--text)]"
                onClick={clearWallets}
              >
                Clear
              </button>
            </div>
          </div>
          <div className="surface scroll-thin mt-1.5 grid max-h-44 gap-1 overflow-y-auto p-1.5">
            {eligibleWallets.map((wallet) => {
              const checked = selectedWalletIds.includes(wallet.id);
              return (
                <label key={wallet.id} className={`wallet-pick ${checked ? 'is-checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleWallet(wallet.id)}
                  />
                  <span className="min-w-0">
                    <span className="block font-semibold">{shortAddress(wallet.address)}</span>
                    <span className="block truncate text-[var(--text-muted)]">
                      {wallet.label ?? 'vault'} · {wallet.custody}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="form-grid-2">
          <div className="field">
            <div className="flex min-h-[22px] items-center gap-1">
              <label className="field-label" htmlFor="schedule-quantity">
                Quantity per wallet
              </label>
            </div>
            <input
              id="schedule-quantity"
              className="input"
              type="number"
              min={1}
              max={100}
              value={quantity}
              onChange={(event) => {
                setQuantity(Math.max(1, Math.min(100, Number(event.target.value) || 1)));
              }}
            />
          </div>
          <div className="field">
            <div className="flex min-h-[22px] items-center gap-1">
              <label className="field-label" htmlFor="schedule-gas-preset">
                Gas preset
              </label>
              <InfoTip label="About the gas preset">
                <p>
                  Sets how much the wallet pays in gas fees for the mint. Calm uses a lower fee,
                  Standard uses the network estimate, and Fast or Aggressive pays more so the mint
                  is picked up sooner.
                </p>
              </InfoTip>
              {displayedGasWei !== undefined &&
              displayedGasSymbol !== undefined &&
              displayedGasDecimals !== undefined ? (
                <PriceValue
                  className="ml-auto font-mono text-[11px] font-semibold text-[var(--text-muted)]"
                  wei={displayedGasWei}
                  decimals={displayedGasDecimals}
                  symbol={displayedGasSymbol}
                  label={formatCompactAmount(
                    formatUnits(displayedGasWei, displayedGasDecimals),
                    displayedGasSymbol,
                  )}
                  detail={`Estimated network fee for the selected wallets at the ${gasPresetLabel.toLowerCase()} preset${
                    gasEstimateWei === undefined ? ' (typical mint gas limit)' : ''
                  }.`}
                />
              ) : null}
            </div>
            <select
              id="schedule-gas-preset"
              className="select"
              value={gasPreset}
              onChange={(event) => {
                setGasPreset(event.target.value as ScheduleGasPreset);
              }}
            >
              {SCHEDULE_GAS_OPTIONS.map((preset) => {
                const gwei = chainGas?.presets?.[preset.api]?.gwei;
                return (
                  <option key={preset.value} value={preset.value}>
                    {gwei === undefined
                      ? preset.label
                      : `${preset.label} · ${formatGweiAmount(gwei)} gwei`}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <div className="flex min-h-[22px] items-center gap-1">
              <label className="field-label" htmlFor="schedule-protection">
                Protection
              </label>
              <InfoTip label="About protection">
                <p>
                  Protection helps prevent paying more than expected. Auto-lock watches the price
                  and stops if it rises above your max price. Free only lets the mint proceed when
                  it costs nothing, and Off skips protection.
                </p>
              </InfoTip>
            </div>
            <select
              id="schedule-protection"
              className="select"
              value={protection}
              onChange={(event) => {
                const next = event.target.value as ProtectionMode;
                setProtection(next);
                if (next !== 'auto') setMaxPrice('');
              }}
            >
              <option value="auto">Auto-lock</option>
              <option value="free">Free only</option>
              <option value="off">Off</option>
            </select>
            {protection === 'off' ? (
              <WarningHint>
                Protection is off. Mintiny will not stop the job if the price is higher than
                expected.
              </WarningHint>
            ) : null}
          </div>
          <div className="field">
            <div className="flex min-h-[22px] items-center gap-1">
              <label className="field-label" htmlFor="schedule-max-price">
                Max price
              </label>
              <InfoTip label="About the max price">
                <p>
                  The most you&apos;ll pay per NFT. If the price goes higher, Mintiny stops the job
                  instead of minting. Only applies to Auto-lock; leave it blank to use the price
                  when the job runs.
                </p>
              </InfoTip>
            </div>
            <input
              id="schedule-max-price"
              className="input"
              type="text"
              inputMode="decimal"
              disabled={protection !== 'auto'}
              placeholder={`${formatUnits(BigInt(selectedStage?.priceWei || '0'), selectedStage?.currency.decimals ?? 18)} ${selectedStage?.currency.symbol ?? ''}`.trim()}
              value={maxPrice}
              onChange={(event) => {
                setMaxPrice(event.target.value);
              }}
            />
          </div>
        </div>

        {estimate || (funding && gasEstimateWei !== undefined) ? (
          <div className="surface grid gap-2 px-3 py-2 text-xs">
            {estimate ? (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                  <span className="text-[var(--text-muted)]">Mint price</span>
                  <InfoTip label="About the mint price">
                    <p>
                      The total mint price for the selected quantity and wallets at the current
                      stage price. Gas fees are not included.
                    </p>
                  </InfoTip>
                </div>
                <span className="tabular font-mono font-semibold">
                  {estimate.wei > 0n ? (
                    <PriceValue
                      wei={estimate.wei}
                      decimals={estimate.decimals}
                      symbol={estimate.symbol}
                      label={estimate.label}
                      detail="Mint price for the selected quantity and wallets. Gas fees are not included."
                    />
                  ) : (
                    estimate.label
                  )}
                </span>
              </div>
            ) : null}
            {funding && gasEstimateWei !== undefined ? (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                  <span className="text-[var(--text-muted)]">Est. gas ({gasPresetLabel})</span>
                  <InfoTip label="About the estimated gas">
                    <p>
                      Estimated network fee for the selected wallets at the {gasPresetLabel} preset.
                      The final cost depends on network conditions when each mint is sent.
                    </p>
                  </InfoTip>
                </div>
                <span className="tabular font-mono font-semibold">
                  <PriceValue
                    wei={gasEstimateWei}
                    decimals={funding.decimals}
                    symbol={funding.symbol}
                    label={formatTokenAmount(gasEstimateWei, funding.decimals, funding.symbol)}
                    detail={`Network fee for ${selectedWalletIds.length} wallet${
                      selectedWalletIds.length === 1 ? '' : 's'
                    } at the ${gasPresetLabel.toLowerCase()} preset.`}
                  />
                </span>
              </div>
            ) : null}
          </div>
        ) : null}

        <FundingPreview
          state={fundingState}
          funding={funding}
          requireFunded={requireFunded}
          onRequireFunded={setRequireFunded}
        />

        <button
          className="btn btn-primary btn-block"
          type="button"
          disabled={busy || selectedWalletIds.length === 0}
          onClick={() => void createJob()}
        >
          {busy ? (
            <>
              <Loader /> Scheduling…
            </>
          ) : (
            'Schedule now'
          )}
        </button>
      </div>

      {error ? (
        <Note tone="danger" role="alert" className="mt-3">
          {error}
        </Note>
      ) : null}
    </div>
  );
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function FundingPreview({
  state,
  funding,
  requireFunded,
  onRequireFunded,
}: {
  state: 'idle' | 'checking' | 'ready' | 'error';
  funding: JobFundingView | null;
  requireFunded: boolean;
  onRequireFunded: (value: boolean) => void;
}) {
  if (state === 'idle') return null;

  if (!funding) {
    return (
      <div className="surface px-3 py-2.5 text-xs">
        {state === 'checking' ? (
          <span className="inline-flex items-center gap-2 text-[var(--text-muted)]">
            <Loader /> Checking wallet balances…
          </span>
        ) : (
          <>
            <p className="m-0 font-semibold text-warning">Wallet funding could not be checked</p>
            <p className="m-0 mt-1 text-[var(--text-muted)]">
              Scheduling still works; each wallet is checked again when a quote is built.
            </p>
          </>
        )}
      </div>
    );
  }

  const short = funding.shortWalletIds.length;
  const unknown = funding.wallets.filter((wallet) => wallet.status === 'unknown').length;
  const tone = short > 0 ? 'badge-danger' : unknown > 0 ? 'badge-warning' : 'badge-success';
  const badgeLabel = short > 0 ? 'Needs funds' : unknown > 0 ? 'Unknown' : 'Funded';

  return (
    <div className="surface px-3 py-3 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="m-0 font-semibold">{funding.summary}</p>
        <span className={`badge ${tone}`}>{badgeLabel}</span>
      </div>
      <p className="m-0 mt-1 text-[var(--text-muted)]">
        {funding.gasKnown
          ? 'Includes an estimated gas cost for this stage.'
          : 'Gas is unknown until the stage can be quoted, so only the mint price was checked.'}
      </p>

      <ul className="m-0 mt-2 grid list-none gap-1.5 p-0">
        {funding.wallets.map((wallet) => (
          <li
            key={wallet.walletId}
            className="flex items-start justify-between gap-2 border-2 border-[var(--border-soft)] bg-[var(--surface)] px-2 py-1.5"
          >
            <div className="min-w-0">
              <span className="font-mono font-semibold">{shortAddress(wallet.address)}</span>
              <span className="mt-0.5 block text-[var(--text-muted)]">{wallet.message}</span>
            </div>
            <span
              className={`shrink-0 font-mono text-[10px] font-semibold tracking-[0.04em] uppercase ${fundingStatusClass(wallet.status)}`}
            >
              {fundingStatusLabel(wallet.status)}
            </span>
          </li>
        ))}
      </ul>

      {short > 0 ? (
        <label className="check-row mt-3">
          <input
            type="checkbox"
            checked={requireFunded}
            onChange={(event) => onRequireFunded(event.target.checked)}
          />
          <span>
            <span className="font-semibold">Do not schedule unless every wallet is funded</span>
            <span className="mt-0.5 block text-[var(--text-muted)]">
              Otherwise the mint is still scheduled and you are warned again at prewarm.
            </span>
          </span>
        </label>
      ) : null}
    </div>
  );
}
