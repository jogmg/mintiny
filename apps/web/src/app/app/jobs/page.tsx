'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';
import { LiveStatusBadge } from '@/components/live-status';
import { Countdown } from '@/components/countdown';
import { ConnectWalletButton } from '@/components/connect-wallet';
import { AppShell, EmptyState, Note, PageHeader, Window } from '@/components/ui';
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
  statusLabel,
  targetLabel,
  windowLabel,
  type JobStatus,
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

      <AppShell>
        <PageHeader
          back={{ href: '/app/drop', label: 'Back to drops' }}
          eyebrow="Scheduler"
          title="Scheduled mints"
          description="Jobs are persisted before they are queued. Statuses update live over the authenticated WebSocket, with a fifteen-second polling fallback for worker-side changes."
          actions={
            <>
              <Link className="btn btn-secondary" href="/app/notifications">
                Notifications
              </Link>
              <Link className="btn btn-primary" href="/app/drop">
                Schedule a mint
              </Link>
            </>
          }
        />

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="segmented" role="tablist" aria-label="Filter jobs">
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
            <p className="m-0">{error}</p>
            {/unauth|session|sign in/i.test(error) ? (
              <ConnectWalletButton className="btn btn-secondary btn-sm mt-3">
                Sign in
              </ConnectWalletButton>
            ) : null}
          </Note>
        ) : null}

        {jobs === null && !error ? (
          <div className="mt-6 grid gap-3" aria-busy="true" aria-label="Loading jobs">
            {[0, 1, 2].map((key) => (
              <div key={key} className="skeleton h-[104px] w-full" />
            ))}
          </div>
        ) : null}

        {jobs !== null && visibleJobs.length === 0 ? (
          <Window title="Job queue" meta={filter === 'active' ? 'ACTIVE' : 'ALL'} className="mt-6">
            <EmptyState
              title={filter === 'active' ? 'No active jobs' : 'No scheduled mints yet'}
              action={
                <Link className="btn btn-primary" href="/app/drop">
                  Resolve a drop
                </Link>
              }
            >
              {filter === 'active'
                ? 'Everything you scheduled has finished. Switch to All to review the history.'
                : 'Open a drop and choose Schedule / watch to queue a job. Mint-now requests still appear on their receipt pages.'}
            </EmptyState>
          </Window>
        ) : null}

        <ul className="m-0 mt-6 grid list-none gap-3 p-0">
          {visibleJobs.map((job) => (
            <JobCard
              key={job.id}
              job={job}
              busy={busy === job.id}
              onCancel={() => void cancelJob(job.id)}
            />
          ))}
        </ul>
      </AppShell>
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
      className={active ? 'is-active' : ''}
      onClick={onClick}
    >
      {label}
    </button>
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

function JobCard({ job, busy, onCancel }: { job: JobView; busy: boolean; onCancel: () => void }) {
  const active = isActiveJob(job.status);
  const deadline = jobDeadline(job);
  const countdown = active ? jobCountdownSeconds(job) : undefined;

  return (
    <li className="card page-enter p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Thumbnail job={job} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`badge ${statusBadgeClass(job.status)}`}>
                {statusLabel(job.status)}
              </span>
              <span className="badge badge-muted">{modeLabel(job.mode)}</span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {shortId(job.id)}
              </span>
            </div>
            <Link
              className="mt-2 block truncate text-[17px] leading-tight font-bold tracking-[-0.02em] hover:text-brand"
              href={`/app/jobs/${encodeURIComponent(job.id)}`}
            >
              {targetLabel(job.target)}
            </Link>
            <p className="m-0 mt-1 text-[13px] text-[var(--text-muted)]">
              {job.quantity} × {job.target?.chain ?? 'chain'} · {job.walletIds.length} wallet
              {job.walletIds.length === 1 ? '' : 's'}
              {job.attempts > 0
                ? ` · ${job.attempts} attempt${job.attempts === 1 ? '' : 's'}`
                : ''}
            </p>
            <p className="m-0 mt-1.5 font-mono text-[10.5px] leading-relaxed text-[var(--text-muted)]">
              <JobTiming job={job} active={active} deadline={deadline} countdown={countdown} />
            </p>
            {job.funding && job.funding.shortWalletIds.length > 0 ? (
              <p className="m-0 mt-2 text-xs font-semibold text-[var(--danger)]">
                ! {job.funding.summary}
                {job.funding.gasKnown ? '' : ' · gas is checked again at prewarm'}
              </p>
            ) : null}
            {job.errorMessage ? (
              <p className="m-0 mt-2 text-[13px] text-[var(--danger)]">
                {job.errorCode ? `${job.errorCode}: ` : ''}
                {job.errorMessage}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
          <Link
            className="btn btn-secondary btn-sm"
            href={`/app/jobs/${encodeURIComponent(job.id)}`}
          >
            Details
          </Link>
          {active ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm text-[var(--danger)]"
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
        className="h-12 w-12 shrink-0 border-2 border-[var(--border)] object-cover shadow-[2px_2px_0_var(--shadow)]"
      />
    );
  }
  return (
    <div className="grid h-12 w-12 shrink-0 place-items-center border-2 border-[var(--border)] bg-[var(--surface-muted)] font-mono text-[11px] font-bold shadow-[2px_2px_0_var(--shadow)]">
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
