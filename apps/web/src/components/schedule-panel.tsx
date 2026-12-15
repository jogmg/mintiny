'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { formatUnits, parseUnits } from 'viem';
import { apiFetch } from '@/lib/api';
import type { StageView } from '@/lib/collections';
import { Countdown } from '@/components/countdown';
import {
  formatWhen,
  fundingStatusClass,
  fundingStatusLabel,
  jobDeadline,
  modeLabel,
  targetLabel,
  windowLabel,
  type JobFundingView,
  type JobMode,
  type JobView,
} from '@/lib/jobs';

interface WalletSummary {
  id: string;
  address: string;
  label?: string;
  custody: 'generated' | 'imported' | 'external';
  chainScope: string[];
}

interface MeResponse {
  user: { id: string };
  wallets: WalletSummary[];
  session?: { address: string };
}

type ProtectionMode = 'auto' | 'free' | 'off';
type GasPreset = 'calm' | 'standard' | 'fast' | 'aggressive';
type LoadStatus = 'loading' | 'ready' | 'signed-out';

const WATCH_WINDOWS = [60, 300, 600, 900, 1_800, 3_600];
const GAS_PRESETS: { value: GasPreset; label: string }[] = [
  { value: 'calm', label: 'Calm' },
  { value: 'standard', label: 'Standard' },
  { value: 'fast', label: 'Fast' },
  { value: 'aggressive', label: 'Aggressive' },
];

function isVaultWallet(wallet: WalletSummary): boolean {
  return wallet.custody === 'generated' || wallet.custody === 'imported';
}

function eligibleForChain(wallet: WalletSummary, chain: string): boolean {
  if (!isVaultWallet(wallet)) return false;
  return wallet.chainScope.length === 0 || wallet.chainScope.includes(chain);
}

function recommendedMode(stage?: StageView): JobMode {
  return stage?.status === 'upcoming' ? 'open' : 'at';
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
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [me, setMe] = useState<MeResponse | null>(null);
  const [stageId, setStageId] = useState(stages[0]?.id ?? '');
  const [mode, setMode] = useState<JobMode>(recommendedMode(stages[0]));
  // The datetime-local value depends on the viewer's timezone, so fill it in
  // after mount to keep server and client markup identical.
  const [runAt, setRunAt] = useState('');
  const [watchWindowSec, setWatchWindowSec] = useState(600);
  const [selectedWalletIds, setSelectedWalletIds] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [protection, setProtection] = useState<ProtectionMode>('auto');
  const [maxPrice, setMaxPrice] = useState('');
  const [gasPreset, setGasPreset] = useState<GasPreset>('standard');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<JobView | null>(null);
  const [funding, setFunding] = useState<JobFundingView | null>(null);
  const [fundingState, setFundingState] = useState<'idle' | 'checking' | 'ready' | 'error'>('idle');
  const [requireFunded, setRequireFunded] = useState(false);

  useEffect(() => {
    let active = true;
    setStatus('loading');
    void apiFetch<MeResponse>('/v1/auth/me')
      .then((response) => {
        if (!active) return;
        setMe(response);
        setStatus('ready');
        const eligible = response.wallets.filter((wallet) =>
          eligibleForChain(wallet, collectionChain),
        );
        setSelectedWalletIds(eligible[0] ? [eligible[0].id] : []);
      })
      .catch(() => {
        if (!active) return;
        setMe(null);
        setStatus('signed-out');
      });
    return () => {
      active = false;
    };
  }, [collectionChain]);

  const selectedStage = stages.find((stage) => stage.id === stageId) ?? stages[0];

  useEffect(() => {
    const stage = stages.find((item) => item.id === stageId) ?? stages[0];
    setMode(recommendedMode(stage));
    setRunAt(defaultRunAt(stage));
    setCreated(null);
    setError(null);
  }, [stageId, stages]);

  const eligibleWallets = useMemo(
    () => (me?.wallets ?? []).filter((wallet) => eligibleForChain(wallet, collectionChain)),
    [me, collectionChain],
  );

  const estimate = useMemo(() => {
    if (!selectedStage) return null;
    try {
      const total =
        BigInt(selectedStage.priceWei || '0') *
        BigInt(Math.max(1, quantity)) *
        BigInt(Math.max(1, selectedWalletIds.length));
      if (total === 0n) return 'Free';
      const decimals = selectedStage.currency.decimals ?? 18;
      const amount = formatUnits(total, decimals);
      const trimmed = amount.includes('.') ? amount.replace(/\.?0+$/, '') : amount;
      return `${trimmed || '0'} ${selectedStage.currency.symbol}`;
    } catch {
      return null;
    }
  }, [selectedStage, quantity, selectedWalletIds.length]);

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
    setCreated(null);
    setSelectedWalletIds((current) => {
      if (current.includes(walletId)) return current.filter((id) => id !== walletId);
      if (current.length >= 50) return current;
      return [...current, walletId];
    });
  }

  function selectAllWallets() {
    setCreated(null);
    setSelectedWalletIds(eligibleWallets.slice(0, 50).map((wallet) => wallet.id));
  }

  function clearWallets() {
    setCreated(null);
    setSelectedWalletIds([]);
  }

  function changeMode(next: JobMode) {
    setMode(next);
    setCreated(null);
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
        setError('Scheduled jobs must run within 30 days.');
        return;
      }
      runAtIso = date.toISOString();
    }

    setBusy(true);
    setError(null);
    setCreated(null);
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
      setCreated(job);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the job');
    } finally {
      setBusy(false);
    }
  }

  if (status === 'loading') {
    return (
      <div>
        <h2 className="text-sm font-semibold">Schedule a mint</h2>
        <p className="text-muted mt-2 text-sm">Checking your session and vault wallets…</p>
      </div>
    );
  }

  if (status === 'signed-out') {
    return (
      <div>
        <h2 className="text-sm font-semibold">Schedule a mint</h2>
        <p className="text-muted mt-2 text-sm">
          Sign in before scheduling. Scheduled and watch jobs sign server-side with a vault wallet;
          the browser does not need to stay open.
        </p>
        <Link className="btn btn-primary mt-5 w-full" href="/connect">
          Connect and sign in
        </Link>
      </div>
    );
  }

  if (stages.length === 0) {
    return (
      <div>
        <h2 className="text-sm font-semibold">Schedule a mint</h2>
        <p className="text-muted mt-2 text-sm">No schedulable stage is available for this drop.</p>
      </div>
    );
  }

  if (eligibleWallets.length === 0) {
    return (
      <div>
        <h2 className="text-sm font-semibold">Schedule a mint</h2>
        <p className="text-muted mt-2 text-sm">
          Scheduling requires a vault wallet on {collectionChain}. External wallets can only mint
          while you confirm in the browser.
        </p>
        <Link className="btn btn-primary mt-5 w-full" href="/connect">
          Create a vault wallet
        </Link>
      </div>
    );
  }

  return (
    <div>
      <h2 className="text-sm font-semibold">Schedule a mint</h2>
      <p className="text-muted mt-1 text-xs">
        Jobs are persisted before they run and execute server-side. Choose a stage, wallets, and
        either a run time or watch-on-open.
      </p>

      {created ? <CreatedJob job={created} onAnother={() => setCreated(null)} /> : null}

      <div className="mt-4 space-y-3">
        <label className="block text-xs font-medium">
          Stage
          <select
            className="input mt-1 w-full"
            value={selectedStage?.id ?? ''}
            onChange={(event) => setStageId(event.target.value)}
          >
            {stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.label} · {stage.status}
              </option>
            ))}
          </select>
        </label>

        <div>
          <p className="mb-1 text-xs font-medium">When</p>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-muted p-1" role="group">
            <button
              type="button"
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                mode === 'open' ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink'
              }`}
              aria-pressed={mode === 'open'}
              onClick={() => changeMode('open')}
            >
              The moment it opens
            </button>
            <button
              type="button"
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                mode === 'at' ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink'
              }`}
              aria-pressed={mode === 'at'}
              onClick={() => changeMode('at')}
            >
              At a set time
            </button>
          </div>

          {mode === 'open' ? (
            <div className="mt-2 space-y-2">
              <p className="text-muted text-[11px]">
                {selectedStage?.status === 'upcoming' && selectedStage.startTime ? (
                  <>
                    Opens in <Countdown targetSeconds={selectedStage.startTime} />.{' '}
                  </>
                ) : (
                  'The stage is already open, so watching starts immediately. '
                )}
                The engine pre-warms at T-60s, enters the hot path at T-2s, and polls until the
                watch window ends.
              </p>
              <label className="block text-xs font-medium">
                Watch window
                <select
                  className="input mt-1 w-full"
                  value={watchWindowSec}
                  onChange={(event) => {
                    setWatchWindowSec(Number(event.target.value));
                    setCreated(null);
                  }}
                >
                  {WATCH_WINDOWS.map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {windowLabel(seconds)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
            <label className="mt-2 block text-xs font-medium">
              Run at (your local time)
              <input
                className="input mt-1 w-full"
                type="datetime-local"
                value={runAt}
                onChange={(event) => {
                  setRunAt(event.target.value);
                  setCreated(null);
                }}
              />
              <span className="text-muted mt-1 block text-[11px]">
                Within 30 days. The scheduler pre-warms 60 seconds before this time.
              </span>
            </label>
          )}
        </div>

        <fieldset>
          <div className="flex items-center justify-between gap-2">
            <legend className="text-xs font-medium">
              Vault wallets ({selectedWalletIds.length}/{eligibleWallets.length})
            </legend>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                className="text-brand hover:underline"
                onClick={selectAllWallets}
              >
                Select all
              </button>
              <button
                type="button"
                className="text-muted hover:text-ink hover:underline"
                onClick={clearWallets}
              >
                Clear
              </button>
            </div>
          </div>
          <div className="border-line mt-1 max-h-40 space-y-1 overflow-y-auto rounded-xl border p-2">
            {eligibleWallets.map((wallet) => {
              const checked = selectedWalletIds.includes(wallet.id);
              return (
                <label
                  key={wallet.id}
                  className="hover:bg-surface-muted flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-xs"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={checked}
                    onChange={() => toggleWallet(wallet.id)}
                  />
                  <span className="min-w-0">
                    <span className="block font-mono">{shortAddress(wallet.address)}</span>
                    <span className="text-muted block truncate">
                      {wallet.label ?? 'vault'} · {wallet.custody}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium">
            Quantity per wallet
            <input
              className="input mt-1 w-full"
              type="number"
              min={1}
              max={100}
              value={quantity}
              onChange={(event) => {
                setQuantity(Math.max(1, Math.min(100, Number(event.target.value) || 1)));
                setCreated(null);
              }}
            />
          </label>
          <label className="block text-xs font-medium">
            Gas preset
            <select
              className="input mt-1 w-full"
              value={gasPreset}
              onChange={(event) => {
                setGasPreset(event.target.value as GasPreset);
                setCreated(null);
              }}
            >
              {GAS_PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium">
            Protection
            <select
              className="input mt-1 w-full"
              value={protection}
              onChange={(event) => {
                const next = event.target.value as ProtectionMode;
                setProtection(next);
                if (next !== 'auto') setMaxPrice('');
                setCreated(null);
              }}
            >
              <option value="auto">Auto-lock</option>
              <option value="free">Free only</option>
              <option value="off">Off</option>
            </select>
          </label>
          <label className="block text-xs font-medium">
            Max price per NFT
            <input
              className="input mt-1 w-full disabled:cursor-not-allowed disabled:opacity-50"
              type="text"
              inputMode="decimal"
              disabled={protection !== 'auto'}
              placeholder={`${formatUnits(BigInt(selectedStage?.priceWei || '0'), selectedStage?.currency.decimals ?? 18)} ${selectedStage?.currency.symbol ?? ''}`.trim()}
              value={maxPrice}
              onChange={(event) => {
                setMaxPrice(event.target.value);
                setCreated(null);
              }}
            />
          </label>
        </div>
        <p className="text-muted text-[11px]">
          Leave the max price blank to auto-lock the price detected at run time. With Auto-lock, a
          max price caps each NFT and aborts before sending if the price rises. Free only and Off
          ignore a max price.
        </p>

        {estimate ? (
          <div className="border-line flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-xs">
            <span className="text-muted">Mint value at the current stage price</span>
            <span className="font-semibold">{estimate}</span>
          </div>
        ) : null}

        <FundingPreview
          state={fundingState}
          funding={funding}
          requireFunded={requireFunded}
          onRequireFunded={setRequireFunded}
        />

        <button
          className="btn btn-primary w-full"
          type="button"
          disabled={busy || selectedWalletIds.length === 0}
          onClick={() => void createJob()}
        >
          {busy ? 'Creating job…' : mode === 'open' ? 'Watch for open' : 'Schedule job'}
        </button>
      </div>

      {error ? (
        <p className="mt-3 rounded-lg bg-danger/10 p-3 text-xs text-danger">{error}</p>
      ) : null}

      <div className="border-line text-muted mt-6 space-y-1 border-t pt-4 text-[11px] leading-relaxed">
        <p>
          Scheduled and watch jobs sign server-side with your vault wallet. External wallets can
          only mint now.
        </p>
        <p>
          Jobs run while Mintiny&apos;s scheduler is online. On a best-effort host a missed job
          expires with <span className="font-mono">HOST_OFFLINE</span> and never reports a fake
          success.
        </p>
      </div>
    </div>
  );
}

function CreatedJob({ job, onAnother }: { job: JobView; onAnother: () => void }) {
  const deadline = jobDeadline(job);
  return (
    <div className="border-success/40 bg-success/10 mt-4 rounded-xl border p-4 text-xs">
      <p className="text-success text-xs font-semibold">Job created</p>
      <p className="mt-1 text-sm font-semibold">{targetLabel(job.target)}</p>
      <p className="text-muted mt-1">
        {modeLabel(job.mode)} · {job.quantity} × {job.walletIds.length} wallet
        {job.walletIds.length === 1 ? '' : 's'}
      </p>
      <p className="text-muted mt-1">
        {job.mode === 'open'
          ? `Watching until ${formatWhen(deadline)} (${windowLabel(job.watchWindowSec)})`
          : `Runs ${formatWhen(job.runAt)}`}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link className="btn btn-primary text-xs" href={`/app/jobs/${encodeURIComponent(job.id)}`}>
          Open job
        </Link>
        <Link className="btn btn-secondary text-xs" href="/app/jobs">
          All jobs
        </Link>
        <button className="btn btn-ghost text-xs" type="button" onClick={onAnother}>
          Schedule another
        </button>
      </div>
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
      <div className="border-line rounded-xl border px-3 py-2 text-xs">
        {state === 'checking' ? (
          <span className="text-muted">Checking wallet balances…</span>
        ) : (
          <>
            <p className="font-semibold text-warning">Wallet funding could not be checked</p>
            <p className="text-muted mt-1">
              Scheduling still works; each wallet is checked again when a quote is built.
            </p>
          </>
        )}
      </div>
    );
  }

  const short = funding.shortWalletIds.length;
  const unknown = funding.wallets.filter((wallet) => wallet.status === 'unknown').length;
  const tone = short > 0 ? 'text-danger' : unknown > 0 ? 'text-warning' : 'text-success';

  return (
    <div className="border-line rounded-xl border px-3 py-3 text-xs">
      <p className={`font-semibold ${tone}`}>{funding.summary}</p>
      <p className="text-muted mt-1">
        {funding.gasKnown
          ? 'Includes an estimated gas cost for this stage.'
          : 'Gas is unknown until the stage can be quoted, so only the mint price was checked.'}
      </p>

      <ul className="mt-2 space-y-1">
        {funding.wallets.map((wallet) => (
          <li
            key={wallet.walletId}
            className="bg-surface-muted flex items-start justify-between gap-2 rounded-lg px-2 py-1.5"
          >
            <div className="min-w-0">
              <span className="font-mono">{shortAddress(wallet.address)}</span>
              <span className="text-muted mt-0.5 block">{wallet.message}</span>
            </div>
            <span className={`shrink-0 font-semibold ${fundingStatusClass(wallet.status)}`}>
              {fundingStatusLabel(wallet.status)}
            </span>
          </li>
        ))}
      </ul>

      {short > 0 ? (
        <label className="mt-3 flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={requireFunded}
            onChange={(event) => onRequireFunded(event.target.checked)}
          />
          <span>
            Do not schedule unless every wallet is funded
            <span className="text-muted mt-0.5 block">
              Otherwise the job is still created and you are warned again at prewarm.
            </span>
          </span>
        </label>
      ) : null}
    </div>
  );
}
