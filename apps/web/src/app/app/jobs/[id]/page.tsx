'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { LuArrowLeft } from 'react-icons/lu';
import { SiteHeader } from '@/components/site-header';
import { LiveStatusBadge } from '@/components/live-status';
import { Countdown } from '@/components/countdown';
import { AppShell, EmptyState, Note, Window } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import {
  formatWhen,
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
import { useRealtimeEvents } from '@/lib/use-realtime';

export default function JobDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [job, setJob] = useState<JobView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'cancel' | 'retry' | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const lastSeq = useRef(0);
  const refreshTimer = useRef<number | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      const result = await apiFetch<JobView>(`/v1/jobs/${encodeURIComponent(params.id)}`);
      setJob(result);
      setError(null);
      setUpdatedAt(Date.now());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the job');
    }
  }, [params.id]);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current !== undefined) return;
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = undefined;
      void refresh();
    }, 400);
  }, [refresh]);

  useEffect(() => {
    if (refreshTimer.current !== undefined) {
      window.clearTimeout(refreshTimer.current);
      refreshTimer.current = undefined;
    }
    lastSeq.current = 0;
    setJob(null);
    setError(null);
    setUpdatedAt(null);
  }, [params.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const status = job?.status;
  useEffect(() => {
    if (!status || isTerminalJob(status)) return;
    // The socket carries status frames; polling fills in timeline events and
    // covers worker-side changes that cannot push.
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => window.clearInterval(timer);
  }, [status, refresh]);

  useEffect(
    () => () => {
      if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current);
    },
    [],
  );

  useEffect(() => {
    lastSeq.current = Math.max(lastSeq.current, maxEventSeq(job));
  }, [job]);

  const applyReplayedEvents = useCallback((raw: unknown) => {
    if (!Array.isArray(raw)) return;
    const incoming = raw.filter(isJobEvent);
    if (incoming.length === 0) return;

    lastSeq.current = Math.max(lastSeq.current, ...incoming.map((event) => event.seq));
    setJob((current) => (current ? mergeJobEvents(current, incoming) : current));
  }, []);

  const { status: realtimeStatus } = useRealtimeEvents(
    (event) => {
      if (event.type === 'job.updated') {
        const update = parseJobUpdate(event.job);
        // Frames are per-user, so a retry or another tab can deliver updates
        // for a different job. Ignore those instead of merging them here.
        if (!update || update.id !== params.id) return;
        setJob((current) =>
          current && current.id === update.id ? mergeJobUpdate(current, update) : current,
        );
        setUpdatedAt(Date.now());
        // Pull the persisted event so the timeline keeps pace with the badge.
        scheduleRefresh();
        return;
      }
      if (event.type === 'job.events') applyReplayedEvents(event.events);
    },
    { resume: { jobId: params.id, lastEventId: () => lastSeq.current } },
  );

  async function act(action: 'cancel' | 'retry') {
    if (!job) return;
    setBusy(action);
    setError(null);
    try {
      const result = await apiFetch<JobView>(`/v1/jobs/${encodeURIComponent(job.id)}/${action}`, {
        method: 'POST',
      });
      if (action === 'retry') {
        // Retry creates a new job; follow it so the user lands on the attempt.
        router.push(`/app/jobs/${encodeURIComponent(result.id)}`);
        return;
      }
      setJob((current) => (current ? { ...current, ...result } : result));
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} the job`);
    } finally {
      setBusy(null);
    }
  }

  const countdown = job && isActiveJob(job.status) ? jobCountdownSeconds(job) : undefined;
  const deadline = job ? jobDeadline(job) : undefined;
  const dropRef = job?.target?.slug ?? job?.target?.contract;

  return (
    <main className="min-h-screen">
      <SiteHeader />

      <AppShell>
        <div className="page-enter flex flex-wrap items-center justify-between gap-3">
          <Link className="back-link" href="/app/jobs">
            <LuArrowLeft aria-hidden="true" /> All scheduled mints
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
          <div className="mt-6 grid gap-3" aria-busy="true" aria-label="Loading job">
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
                  <span
                    className={`badge ${statusBadgeClass(job.status)}`}
                    aria-live="polite"
                  >
                    {statusLabel(job.status)}
                  </span>
                  <span className="badge badge-muted">{modeLabel(job.mode)}</span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">
                    {shortId(job.id)}
                  </span>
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
                    {busy === 'cancel' ? 'Cancelling…' : 'Cancel job'}
                  </button>
                ) : null}
                {['failed', 'partial', 'expired'].includes(job.status) ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy !== null}
                    onClick={() => void act('retry')}
                  >
                    {busy === 'retry' ? 'Retrying…' : 'Retry now'}
                  </button>
                ) : null}
              </div>
            </div>

            <div className="mt-6 grid gap-5">
              <Window title="Job record" meta={shortId(job.id)} className="page-enter">
                <dl className="meta-grid m-0">
                  <Row label="Mode" value={modeLabel(job.mode)} />
                  <Row label="Run at" value={formatWhen(job.runAt)} />
                  {job.mode === 'open' ? (
                    <>
                      <Row label="Watch window" value={windowLabel(job.watchWindowSec)} />
                      <Row label="Watch deadline" value={formatWhen(deadline)} />
                    </>
                  ) : null}
                  <Row label="Created" value={formatWhen(job.createdAt)} />
                  <Row label="Started" value={formatWhen(job.startedAt)} />
                  <Row label="Finished" value={formatWhen(job.finishedAt)} />
                  <Row label="Gas preset" value={job.gasPreset} />
                  <Row label="Attempts" value={String(job.attempts)} />
                  <Row label="Protection" value={protectionLabel(job)} />
                </dl>
                {job.errorMessage ? (
                  <Note tone="danger" className="mt-4">
                    <span className="font-semibold">
                      {job.errorCode ? `${job.errorCode}: ` : ''}
                    </span>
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
                          ? 'text-[var(--danger)]'
                          : job.funding.wallets.some((wallet) => wallet.status === 'unknown')
                            ? 'text-[var(--warning)]'
                            : 'text-[var(--success)]'
                      }`}
                    >
                      {job.funding.summary}
                    </p>
                    <span
                      className={`badge ${
                        job.funding.shortWalletIds.length > 0
                          ? 'badge-danger'
                          : job.funding.wallets.some((wallet) => wallet.status === 'unknown')
                            ? 'badge-warning'
                            : 'badge-success'
                      }`}
                    >
                      {job.funding.shortWalletIds.length > 0
                        ? 'Needs funds'
                        : job.funding.wallets.some((wallet) => wallet.status === 'unknown')
                          ? 'Unknown'
                          : 'Funded'}
                    </span>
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
                      compared. It is estimated again at prewarm.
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
                        ? 'No events recorded'
                        : 'Waiting for the first event…'
                    }
                  >
                    {isTerminalJob(job.status)
                      ? 'No events were recorded for this job.'
                      : 'Live updates will appear here as the job moves through the scheduler.'}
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

            <div className="mt-6 border-t-2 border-dashed border-[var(--border-soft)] pt-4 font-mono text-[10.5px] leading-relaxed text-[var(--text-muted)]">
              <p className="m-0">
                The timeline is durable: every transition is persisted with a sequence number, and a
                reconnecting socket replays missed events after{' '}
                <code className="mono-chip">lastEventId</code>.
              </p>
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

function Row({ label, value }: { label: string; value: string }) {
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
      ? 'text-[var(--danger)]'
      : event.level === 'warn'
        ? 'text-[var(--warning)]'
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
        <span className={`timeline-type ${tone}`}>{event.type}</span>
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

  if (typeof data.deadline === 'string') parts.push(`deadline ${formatWhen(data.deadline)}`);
  if (typeof data.runAt === 'string') parts.push(`run at ${formatWhen(data.runAt)}`);
  if (typeof data.prewarmed === 'number') parts.push(`${data.prewarmed} prewarmed`);
  if (typeof data.submitted === 'number') parts.push(`${data.submitted} submitted`);
  if (typeof data.successes === 'number') parts.push(`${data.successes} succeeded`);
  if (typeof data.failures === 'number') parts.push(`${data.failures} failed`);

  return parts.length > 0 ? parts.join(' · ') : null;
}

function protectionLabel(job: JobView): string {
  if (job.protection.mode === 'max-unit') {
    return `max ${job.protection.maxPriceWei ?? '—'} wei / NFT`;
  }
  if (job.protection.mode === 'max-total') {
    return `max ${job.protection.maxTotalWei ?? '—'} wei total`;
  }
  if (job.protection.mode === 'auto') return 'Auto-lock';
  if (job.protection.mode === 'free') return 'Free only';
  if (job.protection.mode === 'off') return 'Off';
  return job.protection.mode;
}
