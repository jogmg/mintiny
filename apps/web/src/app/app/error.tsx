'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { AppShell, Note, Window } from '@/components/ui';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <AppShell narrow>
      <Window title="Desk fault" meta="ERROR" className="page-enter mt-6">
        <p className="eyebrow text-brand">Error</p>
        <h1 className="page-title mt-2">This desk view could not load</h1>
        <p className="body-copy mt-3">
          The screen failed while rendering. Your session, wallets, and scheduled jobs are
          unaffected. Try again, or head back to a known screen.
        </p>
        <Note tone="danger" role="alert" className="mt-5">
          {error.message || 'An unexpected error occurred.'}
          {error.digest ? (
            <span className="mt-1 block font-mono text-[10.5px] text-[var(--text-muted)]">
              Digest {error.digest}
            </span>
          ) : null}
        </Note>
        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={reset}>
            Try again
          </button>
          <Link className="btn btn-secondary" href="/app/drop">
            Resolve a drop
          </Link>
          <Link className="btn btn-ghost" href="/app/jobs">
            Jobs
          </Link>
        </div>
      </Window>
    </AppShell>
  );
}
