'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { SiteHeader } from '@/components/site-header';
import { LiveStatusBadge } from '@/components/live-status';
import { Countdown } from '@/components/countdown';
import { apiFetch } from '@/lib/api';
import {
  formatWhen,
  fundingStatusClass,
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
  statusClass,
  statusLabel,
  targetLabel,
  windowLabel,
  type JobEventView,
  type JobView,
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

      <div className="mx-auto w-full max-w-4xl px-6 py-12 sm:py-16">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link className="text-muted hover:text-ink text-sm" href="/app/jobs">
            ← All scheduled mints
          </Link>
          <div className="flex items-center gap-3">
            <LiveStatusBadge status={realtimeStatus} />
            {updatedAt ? (
              <span className="text-muted text-xs" aria-live="polite">
                Updated {new Date(updatedAt).toLocaleTimeString()}
              </span>
            ) : null}
          </div>
        </div>

        {error ? (
          <div className="mt-6 rounded-lg bg-danger/10 p-4 text-sm text-danger">{error}</div>
        ) : null}

        {!job && !error ? <div className="card mt-6 h-48 animate-pulse" /> : null}

        {job ? (
          <>
            <div className="mt-6 flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`text-sm font-semibold ${statusClass(job.status)}`}
                    aria-live="polite"
                  >
                    {statusLabel(job.status)}
                  </span>
                  <span className="pill text-muted px-2 py-0.5 text-[11px]">
                    {modeLabel(job.mode)}
                  </span>
                  <span className="text-muted font-mono text-xs">{shortId(job.id)}</span>
                </div>
                <h1 className="mt-2 text-3xl font-bold tracking-tight">
                  {targetLabel(job.target)}
                </h1>
                <p className="text-muted mt-2 text-sm">
                  {job.target?.stageLabel ?? 'Mint stage'} · {job.target?.chain ?? 'chain'} ·{' '}
                  {job.quantity} × {job.walletIds.length} wallet
                  {job.walletIds.length === 1 ? '' : 's'}
                </p>
                {countdown ? (
                  <p className="text-brand mt-2 text-sm font-semibold">
                    {job.mode === 'open' ? 'Opens in' : 'Runs in'}{' '}
                    <Countdown targetSeconds={countdown} />
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {dropRef ? (
                  <Link className="btn btn-ghost" href={`/app/drop/${encodeURIComponent(dropRef)}`}>
                    Open drop
                  </Link>
                ) : null}
                {isActiveJob(job.status) ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy !== null}
                    onClick={() => void act('cancel')}
                  >
                    {busy === 'cancel' ? 'Cancelling…' : 'Cancel job'}
                  </button>
                ) : null}
                {['failed', 'partial', 'expired'].includes(job.status) ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy !== null}
                    onClick={() => void act('retry')}
                  >
                    {busy === 'retry' ? 'Retrying…' : 'Retry now'}
                  </button>
                ) : null}
              </div>
            </div>

            <div className="card mt-6 p-6">
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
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
                <div>
                  <dt className="text-muted text-xs font-semibold tracking-[0.12em] uppercase">
                    Protection
                  </dt>
                  <dd className="mt-1 font-medium">{protectionLabel(job)}</dd>
                </div>
              </dl>
              {job.errorMessage ? (
                <p className="mt-4 text-sm text-danger">
                  {job.errorCode ? `${job.errorCode}: ` : ''}
                  {job.errorMessage}
                </p>
              ) : null}
            </div>

            {job.funding ? (
              <div className="card mt-6 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold">Wallet funding</h2>
                  <span className="text-muted text-xs">
                    Checked {formatWhen(job.funding.checkedAt)}
                  </span>
                </div>
                <p
                  className={`mt-2 text-sm font-semibold ${
                    job.funding.shortWalletIds.length > 0
                      ? 'text-danger'
                      : job.funding.wallets.some((wallet) => wallet.status === 'unknown')
                        ? 'text-warning'
                        : 'text-success'
                  }`}
                >
                  {job.funding.summary}
                </p>
                <ul className="mt-3 space-y-2 text-sm">
                  {job.funding.wallets.map((wallet) => (
                    <li
                      key={wallet.walletId}
                      className="border-line flex flex-wrap items-start justify-between gap-2 rounded-lg border px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-xs">{wallet.address}</p>
                        <p className="text-muted mt-1 text-xs">{wallet.message}</p>
                      </div>
                      <span
                        className={`text-xs font-semibold ${fundingStatusClass(wallet.status)}`}
                      >
                        {fundingStatusLabel(wallet.status)}
                      </span>
                    </li>
                  ))}
                </ul>
                {!job.funding.gasKnown ? (
                  <p className="text-muted mt-3 text-xs">
                    Gas was not available when this check ran, so only the mint price was compared.
                    It is estimated again at prewarm.
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="card mt-6 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">Timeline</h2>
                <span className="text-muted text-xs">
                  {(job.events ?? []).length} event{(job.events ?? []).length === 1 ? '' : 's'}
                </span>
              </div>
              <ol className="mt-4 space-y-4">
                {(job.events ?? []).map((event) => (
                  <EventRow key={event.seq} event={event} />
                ))}
                {(job.events ?? []).length === 0 ? (
                  <li className="text-muted text-sm">
                    {isTerminalJob(job.status)
                      ? 'No events were recorded for this job.'
                      : 'Waiting for the first event…'}
                  </li>
                ) : null}
              </ol>
            </div>

            <div className="border-line text-muted mt-6 border-t pt-4 text-xs leading-relaxed">
              <p>
                The timeline is durable: every transition is persisted with a sequence number, and a
                reconnecting socket replays missed events after <code>lastEventId</code>.
              </p>
            </div>
          </>
        ) : null}
      </div>
    </main>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted text-xs font-semibold tracking-[0.12em] uppercase">{label}</dt>
      <dd className="mt-1 font-medium">{value}</dd>
    </div>
  );
}

function EventRow({ event }: { event: JobEventView }) {
  const detail = eventDetail(event);
  const tone =
    event.level === 'error' ? 'text-danger' : event.level === 'warn' ? 'text-warning' : 'text-ink';
  const dot =
    event.level === 'error' ? 'bg-danger' : event.level === 'warn' ? 'bg-warning' : 'bg-brand';

  return (
    <li className="border-line relative border-l-2 pl-4">
      <span
        className={`absolute top-1.5 -left-[5px] h-2 w-2 rounded-full ${dot}`}
        aria-hidden="true"
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-sm font-semibold ${tone}`}>{event.type}</span>
        <span className="text-muted text-xs">{formatWhen(event.createdAt)}</span>
      </div>
      {event.message ? <p className="text-muted mt-1 text-sm">{event.message}</p> : null}
      {detail ? <p className="text-muted mt-1 text-xs">{detail}</p> : null}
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
