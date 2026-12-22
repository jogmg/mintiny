'use client';

import { isChainKey, nativeCurrencyFor } from '@mintiny/chains';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { LuArrowLeft } from 'react-icons/lu';
import { AppHeader } from '@/components/app-header';
import { LiveStatusBadge } from '@/components/live-status';
import { Countdown } from '@/components/countdown';
import { PriceValue } from '@/components/price-value';
import { AppShell, EmptyState, Note, Window } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { formatTokenAmount, isValidWei } from '@/lib/prices';
import { refreshUnreadNotificationCount } from '@/lib/notifications';
import {
  formatWhen,
  eventTypeLabel,
  fundingStatusLabel,
  isActiveJob,
  isJobEvent,
  isTerminalJob,
  jobCountdownSeconds,
  jobDeadline,
  maxEventSeq,
  mergeJobEvents,
  mergeJobUpdate,
  modeLabel,
  parseJobUpdate,
  shortId,
  statusLabel,
  targetLabel,
  windowLabel,
  type JobEventView,
  type JobStatus,
  type JobView,
  type WalletFundingStatus,
} from '@/lib/jobs';
import { qk, useJob } from '@/lib/queries';
import { useRealtimeEvents } from '@/lib/use-realtime';
import { toast } from 'sonner';

export default function JobDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<'cancel' | 'retry' | null>(null);
  const lastSeq = useRef(0);
  const refreshTimer = useRef<number | undefined>(undefined);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current !== undefined) return;
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = undefined;
      void queryClient.invalidateQueries({ queryKey: qk.job(params.id) });
    }, 400);
  }, [params.id, queryClient]);

  useEffect(() => {
    if (refreshTimer.current !== undefined) {
      window.clearTimeout(refreshTimer.current);
      refreshTimer.current = undefined;
    }
    lastSeq.current = 0;
  }, [params.id]);

  useEffect(
    () => () => {
      if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current);
    },
    [],
  );

  const applyReplayedEvents = useCallback(
    (raw: unknown) => {
      if (!Array.isArray(raw)) return;
      const incoming = raw.filter(isJobEvent);
      if (incoming.length === 0) return;

      lastSeq.current = Math.max(lastSeq.current, ...incoming.map((event) => event.seq));
      queryClient.setQueryData<JobView>(qk.job(params.id), (current) =>
        current && current.id === params.id ? mergeJobEvents(current, incoming) : current,
      );
    },
    [params.id, queryClient],
  );

  const { status: realtimeStatus } = useRealtimeEvents(
    (event) => {
      if (event.type === 'notification') {
        void refreshUnreadNotificationCount();
        return;
      }
      if (event.type === 'job.updated') {
        const update = parseJobUpdate(event.job);
        // Frames are per-user, so a retry or another tab can deliver updates
        // for a different job. Ignore those instead of merging them here.
        if (!update || update.id !== params.id) return;
        queryClient.setQueryData<JobView>(qk.job(params.id), (current) =>
          current && current.id === update.id ? mergeJobUpdate(current, update) : current,
        );
        // Pull the persisted event so the timeline keeps pace with the badge.
        scheduleRefresh();
        return;
      }
      if (event.type === 'job.events') applyReplayedEvents(event.events);
    },
    {
      resume: { jobId: params.id, lastEventId: () => lastSeq.current },
      onReconnect: () => {
        void queryClient.invalidateQueries({ queryKey: qk.job(params.id) });
      },
    },
  );

  const jobQuery = useJob(params.id, realtimeStatus);
  const job = jobQuery.data ?? null;
  const error = jobQuery.error
    ? jobQuery.error instanceof Error
      ? jobQuery.error.message
      : 'Could not load this scheduled mint'
    : null;
  const updatedAt = jobQuery.dataUpdatedAt || null;

  useEffect(() => {
    lastSeq.current = Math.max(lastSeq.current, maxEventSeq(job));
  }, [job]);

  async function act(action: 'cancel' | 'retry') {
    if (!job) return;
    setBusy(action);
    try {
      const result = await apiFetch<JobView>(`/v1/jobs/${encodeURIComponent(job.id)}/${action}`, {
        method: 'POST',
      });
      if (action === 'retry') {
        toast.success('Mint retried', {
          description: `Started a new attempt for ${targetLabel(job.target)}.`,
        });
        // Retry creates a new job; follow it so the user lands on the attempt.
        router.push(`/app/jobs/${encodeURIComponent(result.id)}`);
        return;
      }
      queryClient.setQueryData<JobView>(qk.job(job.id), (current) =>
        current ? { ...current, ...result } : result,
      );
      await queryClient.invalidateQueries({ queryKey: qk.job(job.id) });
      toast.success('Mint cancelled', {
        description: targetLabel(job.target),
      });
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : action === 'retry'
            ? 'Could not retry this mint'
            : 'Could not cancel this mint';
      toast.error(action === 'retry' ? 'Could not retry mint' : 'Could not cancel mint', {
        description: message,
      });
    } finally {
      setBusy(null);
    }
  }

  const countdown = job && isActiveJob(job.status) ? jobCountdownSeconds(job) : undefined;
  const deadline = job ? jobDeadline(job) : undefined;
  const dropRef = job?.target?.slug ?? job?.target?.contract;

  return (
    <main className="min-h-screen">
      <AppHeader />

      <AppShell>
        <div className="page-enter flex flex-wrap items-center justify-between gap-3">
          <Link className="back-link" href="/app/jobs">
            <LuArrowLeft aria-hidden="true" /> All jobs
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <LiveStatusBadge status={realtimeStatus} />
            {updatedAt ? (
              <span
                className="font-mono text-[10px] tracking-wide text-[var(--text-muted)]"
                aria-live="polite"
              >
                Updated {new Date(updatedAt).toLocaleTimeString()}
              </span>
            ) : null}
          </div>
        </div>

        {error ? (
          <Note tone="danger" role="alert" className="mt-5">
            {error}
          </Note>
        ) : null}

        {!job && !error ? (
          <div className="mt-6 grid gap-3" aria-busy="true" aria-label="Loading scheduled mint">
            <span className="skeleton h-8 w-1/2" />
            <span className="skeleton h-28 w-full" />
            <span className="skeleton h-44 w-full" />
          </div>
        ) : null}

        {job ? (
          <>
            <div className="page-enter mt-5 flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 max-w-3xl">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`badge ${statusBadgeClass(job.status)}`} aria-live="polite">
                    {statusLabel(job.status)}
                  </span>
                  <span className="badge badge-muted">{modeLabel(job.mode)}</span>
                </div>
                <h1 className="page-title mt-3 text-[clamp(26px,3.4vw,42px)]">
                  {targetLabel(job.target)}
                </h1>
                <p className="m-0 mt-2 text-sm text-[var(--text-muted)]">
                  {job.target?.stageLabel ?? 'Mint stage'} · {job.target?.chain ?? 'chain'} ·{' '}
                  {job.quantity} × {job.walletIds.length} wallet
                  {job.walletIds.length === 1 ? '' : 's'}
                </p>
                {countdown ? (
                  <p className="status-line mt-2.5 text-brand">
                    {job.mode === 'open' ? 'Opens in' : 'Runs in'}{' '}
                    <Countdown targetSeconds={countdown} />
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {dropRef ? (
                  <Link
                    className="btn btn-secondary btn-sm"
                    href={`/app/drop/${encodeURIComponent(dropRef)}`}
                  >
                    Open drop
                  </Link>
                ) : null}
                {isActiveJob(job.status) ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy !== null}
                    onClick={() => void act('cancel')}
                  >
                    {busy === 'cancel' ? 'Cancelling…' : 'Cancel mint'}
                  </button>
                ) : null}
                {['failed', 'partial', 'expired'].includes(job.status) ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy !== null}
                    onClick={() => void act('retry')}
                  >
                    {busy === 'retry' ? 'Retrying…' : 'Retry mint'}
                  </button>
                ) : null}
              </div>
            </div>

            <div className="mt-6 grid gap-5">
              <Window title="Scheduled mint details" meta={shortId(job.id)} className="page-enter">
                <dl className="meta-grid m-0">
                  <Row label="Mode" value={modeLabel(job.mode)} />
                  <Row label="Run at" value={formatWhen(job.runAt)} />
                  {job.mode === 'open' ? (
                    <>
                      <Row label="Watch window" value={windowLabel(job.watchWindowSec)} />
                      <Row label="Watch until" value={formatWhen(deadline)} />
                    </>
                  ) : null}
                  <Row label="Created" value={formatWhen(job.createdAt)} />
                  <Row label="Started" value={formatWhen(job.startedAt)} />
                  <Row label="Finished" value={formatWhen(job.finishedAt)} />
                  <Row label="Gas speed" value={gasPresetLabel(job.gasPreset)} />
                  <Row label="Attempts" value={String(job.attempts)} />
                  <Row label="Price protection" value={protectionValue(job)} />
                </dl>
                {job.errorMessage ? (
                  <Note tone="danger" className="mt-4">
                    {job.errorMessage}
                  </Note>
                ) : null}
              </Window>

              {job.funding ? (
                <Window
                  title="Wallet funding"
                  meta={`Checked ${formatWhen(job.funding.checkedAt)}`}
                  className="page-enter"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      className={`m-0 text-sm font-bold ${
                        job.funding.shortWalletIds.length > 0
                          ? 'text-danger'
                          : job.funding.wallets.some((wallet) => wallet.status === 'unknown')
                            ? 'text-warning'
                            : 'text-success'
                      }`}
                    >
                      {job.funding.summary}
                    </p>
                  </div>
                  <ul className="m-0 mt-3 grid list-none gap-2 p-0">
                    {job.funding.wallets.map((wallet) => (
                      <li
                        key={wallet.walletId}
                        className="flex flex-wrap items-start justify-between gap-2 border-2 border-[var(--border-soft)] bg-[var(--surface-muted)] px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="m-0 font-mono text-[11px] font-semibold break-all">
                            {wallet.address}
                          </p>
                          <p className="m-0 mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                            {wallet.message}
                          </p>
                        </div>
                        <span className={`badge ${fundingBadgeClass(wallet.status)}`}>
                          {fundingStatusLabel(wallet.status)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {!job.funding.gasKnown ? (
                    <p className="field-hint mt-3 mb-0">
                      Gas was not available when this check ran, so only the mint price was
                      compared. Mintiny will check gas again right before the mint starts.
                    </p>
                  ) : null}
                </Window>
              ) : null}

              <Window
                title="Timeline"
                meta={`${(job.events ?? []).length} event${(job.events ?? []).length === 1 ? '' : 's'}`}
                className="page-enter"
              >
                {(job.events ?? []).length === 0 ? (
                  <EmptyState
                    title={
                      isTerminalJob(job.status)
                        ? 'No activity recorded'
                        : 'Waiting for the first update…'
                    }
                  >
                    {isTerminalJob(job.status)
                      ? 'No updates were recorded for this mint.'
                      : 'Live updates will appear here as this mint moves through each step.'}
                  </EmptyState>
                ) : (
                  <ol className="timeline m-0 list-none">
                    {(job.events ?? []).map((event) => (
                      <EventRow key={event.seq} event={event} />
                    ))}
                  </ol>
                )}
              </Window>
            </div>
          </>
        ) : null}
      </AppShell>
    </main>
  );
}

function statusBadgeClass(status: JobStatus): string {
  if (status === 'succeeded') return 'badge-success';
  if (status === 'partial' || status === 'warming' || status === 'waiting' || status === 'hot') {
    return 'badge-warning';
  }
  if (status === 'failed' || status === 'expired') return 'badge-danger';
  if (status === 'cancelled') return 'badge-muted';
  return 'badge-upcoming';
}

function fundingBadgeClass(status: WalletFundingStatus): string {
  if (status === 'ok') return 'badge-success';
  if (status === 'short') return 'badge-danger';
  return 'badge-warning';
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="meta-label">{label}</dt>
      <dd className="meta-value">{value}</dd>
    </div>
  );
}

function EventRow({ event }: { event: JobEventView }) {
  const detail = eventDetail(event);
  const tone =
    event.level === 'error'
      ? 'text-danger'
      : event.level === 'warn'
        ? 'text-warning'
        : 'text-[var(--text)]';
  const dot =
    event.level === 'error'
      ? 'timeline-dot timeline-dot-error'
      : event.level === 'warn'
        ? 'timeline-dot timeline-dot-warn'
        : 'timeline-dot timeline-dot-info';

  return (
    <li className="timeline-item">
      <span className={dot} aria-hidden="true" />
      <div className="timeline-header">
        <span className={`timeline-type ${tone}`}>{eventTypeLabel(event.type)}</span>
        <span className="timeline-time">{formatWhen(event.createdAt)}</span>
      </div>
      {event.message ? <p className="timeline-message">{event.message}</p> : null}
      {detail ? <p className="timeline-detail">{detail}</p> : null}
    </li>
  );
}

function eventDetail(event: JobEventView): string | null {
  if (!event.data || typeof event.data !== 'object') return null;
  const data = event.data as Record<string, unknown>;
  const parts: string[] = [];

  if (typeof data.deadline === 'string') parts.push(`due ${formatWhen(data.deadline)}`);
  if (typeof data.runAt === 'string') parts.push(`run at ${formatWhen(data.runAt)}`);
  if (typeof data.prewarmed === 'number') parts.push(`${data.prewarmed} prepared`);
  if (typeof data.submitted === 'number') parts.push(`${data.submitted} sent`);
  if (typeof data.successes === 'number') parts.push(`${data.successes} succeeded`);
  if (typeof data.failures === 'number') parts.push(`${data.failures} failed`);

  return parts.length > 0 ? parts.join(' · ') : null;
}

function protectionValue(job: JobView): ReactNode {
  if (job.protection.mode === 'max-unit' || job.protection.mode === 'max-total') {
    const perUnit = job.protection.mode === 'max-unit';
    const raw = perUnit ? job.protection.maxPriceWei : job.protection.maxTotalWei;
    const currency = jobNativeCurrency(job);
    const suffix = perUnit ? 'per NFT' : 'total';

    if (!raw) return `Max — wei ${suffix}`;
    if (currency && isValidWei(raw)) {
      const label = formatTokenAmount(raw, currency.decimals, currency.symbol);
      return (
        <PriceValue
          wei={raw}
          decimals={currency.decimals}
          symbol={currency.symbol}
          label={`Max ${label} ${suffix}`}
          detail={
            perUnit
              ? 'Highest price per NFT this job will pay.'
              : 'Highest total price this job will pay.'
          }
        />
      );
    }
    return `Max ${raw} wei ${suffix}`;
  }
  if (job.protection.mode === 'auto') return 'Automatic';
  if (job.protection.mode === 'free') return 'Free mints only';
  if (job.protection.mode === 'off') return 'Off';
  return job.protection.mode;
}

function jobNativeCurrency(job: JobView): { symbol: string; decimals: number } | undefined {
  const chain = job.target?.chain ?? job.funding?.chain;
  if (chain && isChainKey(chain)) return nativeCurrencyFor(chain);
  if (job.funding) return { symbol: job.funding.symbol, decimals: job.funding.decimals };
  return undefined;
}

function gasPresetLabel(preset: string): string {
  if (preset === 'calm') return 'Low';
  if (preset === 'standard') return 'Standard';
  if (preset === 'fast') return 'Fast';
  if (preset === 'aggressive') return 'Fastest';
  return preset;
}
