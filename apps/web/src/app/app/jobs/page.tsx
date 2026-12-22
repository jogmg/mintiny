'use client';

import { useQueryClient } from '@tanstack/react-query';
import { AppHeader } from '@/components/app-header';
import { ConnectWalletButton } from '@/components/connect-wallet';
import { Countdown } from '@/components/countdown';
import { LiveStatusBadge } from '@/components/live-status';
import { AppShell, EmptyState, Note, PageHeader, Window } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { refreshUnreadNotificationCount } from '@/lib/notifications';
import {
  formatWhen,
  isActiveJob,
  jobCountdownSeconds,
  jobDeadline,
  mergeJobUpdate,
  modeLabel,
  parseJobUpdate,
  statusLabel,
  targetLabel,
  windowLabel,
  type JobStatus,
  type JobView,
} from '@/lib/jobs';
import { qk, useJobs } from '@/lib/queries';
import { useRealtimeEvents } from '@/lib/use-realtime';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

type JobFilter = 'all' | 'active';

type JobOutcome = 'any' | 'succeeded' | 'partial' | 'failed' | 'cancelled' | 'expired';

const OUTCOME_FILTERS: { value: JobOutcome; label: string }[] = [
  { value: 'any', label: 'All statuses' },
  { value: 'succeeded', label: 'Succeeded' },
  { value: 'partial', label: 'Partly done' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'expired', label: 'Expired' },
];

/** Lower ranks sort first; running jobs outrank warm ones, which outrank waits. */
const ACTIVE_STATUS_RANK: Partial<Record<JobStatus, number>> = {
  firing: 0,
  confirming: 0,
  warming: 1,
  hot: 1,
  queued: 2,
  scheduled: 2,
  waiting: 2,
};

function timestamp(iso?: string): number {
  if (!iso) return 0;
  const value = new Date(iso).getTime();
  return Number.isNaN(value) ? 0 : value;
}

function sortJobs(rows: JobView[]): JobView[] {
  return rows.slice().sort((a, b) => {
    const aActive = isActiveJob(a.status);
    const bActive = isActiveJob(b.status);
    if (aActive !== bActive) return aActive ? -1 : 1;

    if (aActive) {
      const rank = (ACTIVE_STATUS_RANK[a.status] ?? 2) - (ACTIVE_STATUS_RANK[b.status] ?? 2);
      if (rank !== 0) return rank;
      return timestamp(a.runAt ?? a.createdAt) - timestamp(b.runAt ?? b.createdAt);
    }

    return timestamp(b.finishedAt ?? b.createdAt) - timestamp(a.finishedAt ?? a.createdAt);
  });
}

export default function JobsPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<JobFilter>('all');
  const [outcome, setOutcome] = useState<JobOutcome>('any');
  const refreshTimer = useRef<number | undefined>(undefined);

  // Coalesce refreshes triggered by frames for jobs that are not in the list
  // yet (for example a job created from another tab or the bots).
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current !== undefined) return;
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = undefined;
      void queryClient.invalidateQueries({ queryKey: qk.jobs });
    }, 800);
  }, [queryClient]);

  useEffect(
    () => () => {
      if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current);
    },
    [],
  );

  const { status: realtimeStatus } = useRealtimeEvents(
    (event) => {
      if (event.type === 'notification') {
        void refreshUnreadNotificationCount();
        return;
      }
      if (event.type !== 'job.updated') return;
      const update = parseJobUpdate(event.job);
      if (!update) return;

      const rows = queryClient.getQueryData<JobView[]>(qk.jobs);
      if (rows?.some((job) => job.id === update.id)) {
        queryClient.setQueryData<JobView[]>(qk.jobs, (current) => {
          if (!current) return current;
          const index = current.findIndex((job) => job.id === update.id);
          if (index === -1) return current;
          const next = current.slice();
          next[index] = mergeJobUpdate(next[index], update);
          return next;
        });
      } else {
        scheduleRefresh();
      }
    },
    {
      onReconnect: () => {
        void queryClient.invalidateQueries({ queryKey: qk.jobs });
      },
    },
  );

  const jobsQuery = useJobs(realtimeStatus);
  const jobs = jobsQuery.data ?? null;
  const error = jobsQuery.error
    ? jobsQuery.error instanceof Error
      ? jobsQuery.error.message
      : 'Could not load scheduled mints'
    : null;
  const updatedAt = jobsQuery.dataUpdatedAt || null;

  const counts = useMemo(() => {
    const rows = jobs ?? [];
    const byStatus = new Map<JobStatus, number>();
    for (const job of rows) byStatus.set(job.status, (byStatus.get(job.status) ?? 0) + 1);
    return {
      all: rows.length,
      active: rows.filter((job) => isActiveJob(job.status)).length,
      succeeded: byStatus.get('succeeded') ?? 0,
      partial: byStatus.get('partial') ?? 0,
      failed: byStatus.get('failed') ?? 0,
      cancelled: byStatus.get('cancelled') ?? 0,
      expired: byStatus.get('expired') ?? 0,
    };
  }, [jobs]);

  const visibleJobs = useMemo(() => {
    const rows = sortJobs(jobs ?? []);
    if (filter === 'active') return rows.filter((job) => isActiveJob(job.status));
    if (outcome === 'any') return rows;
    return rows.filter((job) => job.status === outcome);
  }, [jobs, filter, outcome]);

  const outcomeLabel = OUTCOME_FILTERS.find((option) => option.value === outcome)?.label ?? 'All';

  async function cancelJob(jobId: string) {
    const job = jobs?.find((row) => row.id === jobId);
    setBusy(jobId);
    queryClient.setQueryData<JobView[]>(
      qk.jobs,
      (current) =>
        current?.map((row) =>
          row.id === jobId ? { ...row, status: 'cancelled' as const } : row,
        ) ?? current,
    );
    try {
      await apiFetch(`/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: qk.jobs });
      toast.success('Mint cancelled', {
        description: job ? targetLabel(job.target) : undefined,
      });
    } catch (cause) {
      await queryClient.invalidateQueries({ queryKey: qk.jobs });
      toast.error('Could not cancel mint', {
        description:
          cause instanceof Error ? cause.message : 'Could not cancel this scheduled mint',
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="min-h-screen">
      <AppHeader />

      <AppShell>
        <PageHeader
          back={{ href: '/app', label: 'Back to drops' }}
          eyebrow="Jobs"
          title="Scheduled mints"
          description="Mintiny saves each scheduled mint before it starts, so it can keep going if you close this page. Statuses update live; if live updates are unavailable, this page refreshes every 15 seconds."
          actions={
            <>
              <Link className="btn btn-primary" href="/app">
                Schedule a mint
              </Link>
            </>
          }
        />

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="segmented" role="tablist" aria-label="Filter scheduled mints">
            <FilterButton
              tab
              active={filter === 'all'}
              label={`All (${counts.all})`}
              onClick={() => setFilter('all')}
            />
            <FilterButton
              tab
              active={filter === 'active'}
              label={`Active (${counts.active})`}
              onClick={() => setFilter('active')}
            />
          </div>
          <div className="flex flex-row items-center sm:flex-col sm:items-end gap-2">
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

        {filter === 'all' ? (
          <div className="card mt-3 w-fit max-w-full p-3">
            <div className="field min-w-[220px]">
              <label className="field-label" htmlFor="jobs-status-filter">
                Status
              </label>
              <select
                id="jobs-status-filter"
                className="select"
                value={outcome}
                onChange={(event) => setOutcome(event.target.value as JobOutcome)}
              >
                {OUTCOME_FILTERS.map((option) => {
                  const count = option.value === 'any' ? counts.all : counts[option.value];
                  return (
                    <option key={option.value} value={option.value}>
                      {option.label} ({count})
                    </option>
                  );
                })}
              </select>
            </div>
          </div>
        ) : null}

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
          <div className="mt-6 grid gap-3" aria-busy="true" aria-label="Loading scheduled mints">
            {[0, 1, 2].map((key) => (
              <div key={key} className="skeleton h-[104px] w-full" />
            ))}
          </div>
        ) : null}

        {jobs !== null && visibleJobs.length === 0 ? (
          <Window
            title="Scheduled mints"
            meta={
              filter === 'active'
                ? 'ACTIVE'
                : outcome === 'any'
                  ? 'ALL'
                  : `ALL · ${outcomeLabel.toUpperCase()}`
            }
            className="mt-6"
          >
            {filter === 'active' ? (
              <EmptyState
                title="No active mints"
                action={
                  <Link className="btn btn-primary" href="/app">
                    Resolve a drop
                  </Link>
                }
              >
                Everything you scheduled has finished. Switch to All to review your history.
              </EmptyState>
            ) : outcome !== 'any' ? (
              <EmptyState
                title={`No ${outcomeLabel.toLowerCase()} mints`}
                action={
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setOutcome('any')}
                  >
                    Show all mints
                  </button>
                }
              >
                No scheduled mints have finished with this status yet. Show all mints to review the
                rest of your history.
              </EmptyState>
            ) : (
              <EmptyState
                title="No scheduled mints yet"
                action={
                  <Link className="btn btn-primary" href="/app">
                    Resolve a drop
                  </Link>
                }
              >
                Open a drop and choose Schedule / watch to schedule a mint. Mints you start now
                appear on their receipt pages.
              </EmptyState>
            )}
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
  tab = false,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  tab?: boolean;
}) {
  return (
    <button
      type="button"
      role={tab ? 'tab' : undefined}
      aria-selected={tab ? active : undefined}
      aria-pressed={tab ? undefined : active}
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
            </div>
            <p className="mt-2 block truncate text-[17px] leading-tight font-bold tracking-[-0.02em]">
              {targetLabel(job.target)}
            </p>
            <p className="m-0 mt-1 text-[13px] text-[var(--text-muted)]">
              {job.quantity} × {job.target?.chain ?? 'chain'} · {job.walletIds.length} wallet
              {job.walletIds.length === 1 ? '' : 's'}
              {job.attempts > 0 ? ` · ${job.attempts} attempt${job.attempts === 1 ? '' : 's'}` : ''}
            </p>
            <p className="m-0 mt-1.5 font-mono text-[10.5px] leading-relaxed text-[var(--text-muted)]">
              <JobTiming job={job} active={active} deadline={deadline} countdown={countdown} />
            </p>
            {job.funding && job.funding.shortWalletIds.length > 0 ? (
              <p className="m-0 mt-2 text-xs font-semibold text-danger">
                {job.funding.summary}
                {job.funding.gasKnown ? '' : ' · gas is checked again before the mint starts'}
              </p>
            ) : null}
            {job.errorMessage ? (
              <p className="m-0 mt-2 text-[13px] text-danger">{job.errorMessage}</p>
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
              className="btn btn-ghost btn-sm text-danger"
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
          ' · checking now'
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
