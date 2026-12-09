'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';
import { apiFetch } from '@/lib/api';
import {
  formatWhen,
  isActiveJob,
  shortId,
  statusClass,
  statusLabel,
  targetLabel,
  type JobView,
} from '@/lib/jobs';
import { useRealtimeEvents } from '@/lib/use-realtime';

export default function JobsPage() {
  const [jobs, setJobs] = useState<JobView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const rows = await apiFetch<JobView[]>('/v1/jobs');
      setJobs(rows);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load jobs');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useRealtimeEvents(() => void refresh());

  async function cancelJob(jobId: string) {
    setBusy(jobId);
    try {
      await apiFetch(`/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not cancel the job');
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
              Jobs are persisted before they are queued. They update live over the authenticated
              WebSocket and fall back to a five-second refresh.
            </p>
          </div>
          <Link className="btn btn-secondary" href="/app/notifications">
            Notifications
          </Link>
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

        {jobs && jobs.length === 0 ? (
          <div className="card mt-8 p-8 text-center">
            <p className="text-lg font-semibold">No scheduled mints yet</p>
            <p className="text-muted mt-2 text-sm">
              Schedule a mint from a drop page to see it here. Until then, mint-now requests still
              appear on their receipt pages.
            </p>
          </div>
        ) : null}

        <ul className="mt-8 space-y-3">
          {(jobs ?? []).map((job) => (
            <li key={job.id} className="card p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-sm font-semibold ${statusClass(job.status)}`}>
                      {statusLabel(job.status)}
                    </span>
                    <span className="text-muted text-xs">{job.mode} mode</span>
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
                    {job.walletIds.length === 1 ? '' : 's'} ·{' '}
                    {formatWhen(job.runAt ?? job.createdAt)}
                  </p>
                  {job.errorMessage ? (
                    <p className="mt-2 text-sm text-danger">
                      {job.errorCode ? `${job.errorCode}: ` : ''}
                      {job.errorMessage}
                    </p>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Link
                    className="btn btn-ghost text-xs"
                    href={`/app/jobs/${encodeURIComponent(job.id)}`}
                  >
                    Details
                  </Link>
                  {isActiveJob(job.status) ? (
                    <button
                      type="button"
                      className="btn btn-secondary text-xs"
                      disabled={busy === job.id}
                      onClick={() => void cancelJob(job.id)}
                    >
                      {busy === job.id ? 'Cancelling…' : 'Cancel'}
                    </button>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
