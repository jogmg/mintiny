'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';
import { LiveStatusBadge } from '@/components/live-status';
import { Countdown } from '@/components/countdown';
import { apiFetch } from '@/lib/api';
import {
  formatWhen,
  isActiveJob,
  jobCountdownSeconds,
  jobDeadline,
  mergeJobUpdate,
  modeLabel,
  parseJobUpdate,
  shortId,
  statusClass,
  statusLabel,
  targetLabel,
  windowLabel,
  type JobView,
} from '@/lib/jobs';
import { useRealtimeEvents } from '@/lib/use-realtime';

type JobFilter = 'all' | 'active';

export default function JobsPage() {
  const [jobs, setJobs] = useState<JobView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<JobFilter>('all');
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const jobsRef = useRef<JobView[] | null>(null);
  const refreshTimer = useRef<number | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      const rows = await apiFetch<JobView[]>('/v1/jobs');
      setJobs(rows);
      setError(null);
      setUpdatedAt(Date.now());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load jobs');
    }
  }, []);

  // Coalesce refreshes triggered by frames for jobs that are not in the list
  // yet (for example a job created from another tab or the bots).
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current !== undefined) return;
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = undefined;
      void refresh();
    }, 800);
  }, [refresh]);

  useEffect(() => {
    void refresh();
    // Worker-side expiry cannot push frames, so keep a slow polling fallback.
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  useEffect(
    () => () => {
      if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current);
    },
    [],
  );

  const { status: realtimeStatus } = useRealtimeEvents((event) => {
    if (event.type !== 'job.updated') return;
    const update = parseJobUpdate(event.job);
    if (!update) return;

    setUpdatedAt(Date.now());
    setJobs((current) => {
      if (!current) return current;
      const index = current.findIndex((job) => job.id === update.id);
      if (index === -1) return current;
      const next = current.slice();
      next[index] = mergeJobUpdate(next[index], update);
      return next;
    });
    if (!jobsRef.current?.some((job) => job.id === update.id)) scheduleRefresh();
  });

  const counts = useMemo(() => {
    const rows = jobs ?? [];
    return {
      all: rows.length,
      active: rows.filter((job) => isActiveJob(job.status)).length,
    };
  }, [jobs]);

  const visibleJobs = useMemo(() => {
    const rows = [...(jobs ?? [])];
    rows.sort((a, b) => {
      const aActive = isActiveJob(a.status);
      const bActive = isActiveJob(b.status);
      if (aActive !== bActive) return aActive ? -1 : 1;
      const aTime = new Date(a.runAt ?? a.createdAt).getTime();
      const bTime = new Date(b.runAt ?? b.createdAt).getTime();
      return aActive ? aTime - bTime : bTime - aTime;
    });
    return filter === 'active' ? rows.filter((job) => isActiveJob(job.status)) : rows;
  }, [jobs, filter]);

  async function cancelJob(jobId: string) {
    setBusy(jobId);
    setError(null);
    setJobs(
      (current) =>
        current?.map((job) =>
          job.id === jobId ? { ...job, status: 'cancelled' as const } : job,
        ) ?? current,
    );
    try {
      await apiFetch(`/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not cancel the job');
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="min-h-screen">
      <SiteHeader />

      <div className="mx-auto w-full max-w-5xl px-6 py-12 sm:py-16">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link className="text-muted hover:text-ink text-sm" href="/app/drop">
              ← Back to drops
            </Link>
            <p className="text-brand mt-6 text-xs font-semibold tracking-[0.18em] uppercase">
              Scheduler
            </p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight">Scheduled mints</h1>
            <p className="text-muted mt-3 max-w-2xl text-sm leading-relaxed">
              Jobs are persisted before they are queued. Statuses update live over the authenticated
              WebSocket, with a fifteen-second polling fallback for worker-side changes.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link className="btn btn-secondary" href="/app/notifications">
              Notifications
            </Link>
            <Link className="btn btn-primary" href="/app/drop">
              Schedule a mint
            </Link>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="bg-surface-muted flex gap-1 rounded-xl p-1" role="tablist">
            <FilterButton
              active={filter === 'active'}
              label={`Active (${counts.active})`}
              onClick={() => setFilter('active')}
            />
            <FilterButton
              active={filter === 'all'}
              label={`All (${counts.all})`}
              onClick={() => setFilter('all')}
            />
          </div>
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
          <div className="mt-6 rounded-lg bg-danger/10 p-4 text-sm text-danger">
            <p>{error}</p>
            {/unauth|session|sign in/i.test(error) ? (
              <Link className="btn btn-secondary mt-3" href="/connect">
                Sign in
              </Link>
            ) : null}
          </div>
        ) : null}

        {jobs === null && !error ? (
          <div className="mt-8 space-y-3">
            {[0, 1, 2].map((key) => (
              <div key={key} className="card h-24 animate-pulse p-5" />
            ))}
          </div>
        ) : null}

        {jobs !== null && visibleJobs.length === 0 ? (
          <div className="card mt-8 p-8 text-center">
            <p className="text-lg font-semibold">
              {filter === 'active' ? 'No active jobs' : 'No scheduled mints yet'}
            </p>
            <p className="text-muted mt-2 text-sm">
              {filter === 'active'
                ? 'Everything you scheduled has finished. Switch to All to review the history.'
                : 'Open a drop and choose Schedule / watch to queue a job. Mint-now requests still appear on their receipt pages.'}
            </p>
            <Link className="btn btn-primary mt-5" href="/app/drop">
              Resolve a drop
            </Link>
          </div>
        ) : null}

        <ul className="mt-8 space-y-3">
          {visibleJobs.map((job) => (
            <JobCard
              key={job.id}
              job={job}
              busy={busy === job.id}
              onCancel={() => void cancelJob(job.id)}
            />
          ))}
        </ul>
      </div>
    </main>
  );
}

function FilterButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
        active ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink'
      }`}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function JobCard({ job, busy, onCancel }: { job: JobView; busy: boolean; onCancel: () => void }) {
  const active = isActiveJob(job.status);
  const deadline = jobDeadline(job);
  const countdown = active ? jobCountdownSeconds(job) : undefined;

  return (
    <li className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <Thumbnail job={job} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-sm font-semibold ${statusClass(job.status)}`}>
                {statusLabel(job.status)}
              </span>
              <span className="pill text-muted px-2 py-0.5 text-[11px]">{modeLabel(job.mode)}</span>
              <span className="text-muted font-mono text-xs">{shortId(job.id)}</span>
            </div>
            <Link
              className="hover:text-brand mt-1 block truncate text-lg font-semibold"
              href={`/app/jobs/${encodeURIComponent(job.id)}`}
            >
              {targetLabel(job.target)}
            </Link>
            <p className="text-muted mt-1 text-sm">
              {job.quantity} × {job.target?.chain ?? 'chain'} · {job.walletIds.length} wallet
              {job.walletIds.length === 1 ? '' : 's'}
              {job.attempts > 0 ? ` · ${job.attempts} attempt${job.attempts === 1 ? '' : 's'}` : ''}
            </p>
            <p className="text-muted mt-1 text-xs">
              <JobTiming job={job} active={active} deadline={deadline} countdown={countdown} />
            </p>
            {job.funding && job.funding.shortWalletIds.length > 0 ? (
              <p className="mt-1 text-xs font-semibold text-danger">
                {job.funding.summary}
                {job.funding.gasKnown ? '' : ' · gas is checked again at prewarm'}
              </p>
            ) : null}
            {job.errorMessage ? (
              <p className="mt-2 text-sm text-danger">
                {job.errorCode ? `${job.errorCode}: ` : ''}
                {job.errorMessage}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Link className="btn btn-ghost text-xs" href={`/app/jobs/${encodeURIComponent(job.id)}`}>
            Details
          </Link>
          {active ? (
            <button
              type="button"
              className="btn btn-secondary text-xs"
              disabled={busy}
              onClick={onCancel}
            >
              {busy ? 'Cancelling…' : 'Cancel'}
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function Thumbnail({ job }: { job: JobView }) {
  const label = targetLabel(job.target);
  if (job.target?.image) {
    return (
      <img
        src={job.target.image}
        alt={`${label} artwork`}
        className="border-line h-12 w-12 shrink-0 rounded-lg border object-cover"
      />
    );
  }
  return (
    <div className="bg-surface-muted border-line text-muted grid h-12 w-12 shrink-0 place-items-center rounded-lg border text-sm font-bold">
      {label.slice(0, 2).toUpperCase()}
    </div>
  );
}

function JobTiming({
  job,
  active,
  deadline,
  countdown,
}: {
  job: JobView;
  active: boolean;
  deadline?: string;
  countdown?: number;
}) {
  if (!active) {
    return <>Finished {formatWhen(job.finishedAt ?? job.createdAt)}</>;
  }

  if (job.mode === 'open') {
    return (
      <>
        Watching until {formatWhen(deadline)} ({windowLabel(job.watchWindowSec)})
        {countdown ? (
          <>
            {' '}
            · opens in <Countdown targetSeconds={countdown} />
          </>
        ) : (
          ' · polling now'
        )}
      </>
    );
  }

  if (!countdown) return <>Running now</>;

  return (
    <>
      Runs {formatWhen(job.runAt)} · in <Countdown targetSeconds={countdown} />
    </>
  );
}
