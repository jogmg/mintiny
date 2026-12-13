'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { SiteHeader } from '@/components/site-header';
import { apiFetch } from '@/lib/api';
import {
  formatWhen,
  isActiveJob,
  isTerminalJob,
  shortId,
  statusClass,
  statusLabel,
  targetLabel,
  type JobEventView,
  type JobView,
} from '@/lib/jobs';
import { useRealtimeEvents } from '@/lib/use-realtime';

export default function JobDetailPage() {
  const params = useParams<{ id: string }>();
  const [job, setJob] = useState<JobView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'cancel' | 'retry' | null>(null);
  const lastSeq = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const result = await apiFetch<JobView>(`/v1/jobs/${encodeURIComponent(params.id)}`);
      setJob(result);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the job');
    }
  }, [params.id]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!job || !isTerminalJob(job.status)) void refresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [refresh, job?.status]);

  useEffect(() => {
    const latest = (job?.events ?? []).reduce((max, event) => Math.max(max, event.seq), 0);
    lastSeq.current = Math.max(lastSeq.current, latest);
  }, [job]);

  const applyReplayedEvents = useCallback((raw: unknown) => {
    if (!Array.isArray(raw)) return;
    const incoming = raw.filter(isJobEvent);
    if (incoming.length === 0) return;

    lastSeq.current = Math.max(lastSeq.current, ...incoming.map((event) => event.seq));

    setJob((current) => {
      if (!current) return current;
      const bySeq = new Map<number, JobEventView>();
      for (const event of current.events ?? []) bySeq.set(event.seq, event);
      for (const event of incoming) bySeq.set(event.seq, event);
      return {
        ...current,
        events: [...bySeq.values()].sort((a, b) => a.seq - b.seq),
      };
    });
  }, []);

  useRealtimeEvents(
    (event) => {
      if (event.type === 'job.updated') {
        void refresh();
        return;
      }
      if (event.type === 'job.events') applyReplayedEvents(event.events);
    },
    { resume: { jobId: params.id, lastEventId: () => lastSeq.current } },
  );

  async function act(action: 'cancel' | 'retry') {
    if (!job) return;
    setBusy(action);
    try {
      await apiFetch(`/v1/jobs/${encodeURIComponent(job.id)}/${action}`, { method: 'POST' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} the job`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="min-h-screen">
      <SiteHeader />

      <div className="mx-auto w-full max-w-4xl px-6 py-12 sm:py-16">
        <Link className="text-muted hover:text-ink text-sm" href="/app/jobs">
          ← All scheduled mints
        </Link>

        {error ? (
          <div className="mt-6 rounded-lg bg-danger/10 p-4 text-sm text-danger">{error}</div>
        ) : null}

        {!job && !error ? <div className="card mt-6 h-48 animate-pulse" /> : null}

        {job ? (
          <>
            <div className="mt-6 flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-sm font-semibold ${statusClass(job.status)}`}>
                    {statusLabel(job.status)}
                  </span>
                  <span className="text-muted text-xs">{job.mode} mode</span>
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
              </div>

              <div className="flex items-center gap-2">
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
                <Row label="Run at" value={formatWhen(job.runAt)} />
                {job.mode === 'open' ? (
                  <Row label="Watch window" value={`${Math.round(job.watchWindowSec / 60)} min`} />
                ) : null}
                <Row label="Created" value={formatWhen(job.createdAt)} />
                <Row label="Started" value={formatWhen(job.startedAt)} />
                <Row label="Finished" value={formatWhen(job.finishedAt)} />
                <Row label="Gas preset" value={job.gasPreset} />
                <Row
                  label="Protection"
                  value={
                    job.protection.mode === 'max-unit'
                      ? `max ${job.protection.maxPriceWei ?? '—'} wei / NFT`
                      : job.protection.mode === 'max-total'
                        ? `max ${job.protection.maxTotalWei ?? '—'} wei total`
                        : job.protection.mode
                  }
                />
              </dl>
              {job.errorMessage ? (
                <p className="mt-4 text-sm text-danger">
                  {job.errorCode ? `${job.errorCode}: ` : ''}
                  {job.errorMessage}
                </p>
              ) : null}
            </div>

            <div className="card mt-6 p-6">
              <h2 className="text-lg font-semibold">Timeline</h2>
              <ol className="mt-4 space-y-4">
                {(job.events ?? []).map((event) => (
                  <li key={event.seq} className="border-line border-l-2 pl-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-sm font-semibold ${
                          event.level === 'error'
                            ? 'text-danger'
                            : event.level === 'warn'
                              ? 'text-warning'
                              : 'text-ink'
                        }`}
                      >
                        {event.type}
                      </span>
                      <span className="text-muted text-xs">{formatWhen(event.createdAt)}</span>
                    </div>
                    {event.message ? (
                      <p className="text-muted mt-1 text-sm">{event.message}</p>
                    ) : null}
                  </li>
                ))}
                {(job.events ?? []).length === 0 ? (
                  <li className="text-muted text-sm">No events recorded yet.</li>
                ) : null}
              </ol>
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

function isJobEvent(value: unknown): value is JobEventView {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { seq?: unknown }).seq === 'number' &&
    typeof (value as { type?: unknown }).type === 'string' &&
    typeof (value as { createdAt?: unknown }).createdAt === 'string'
  );
}
