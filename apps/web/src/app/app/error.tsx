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
      <Window title="Something went wrong" meta="ERROR" tone="error" className="page-enter mt-6">
        <p className="eyebrow text-brand">Error</p>
        <h1 className="page-title mt-2">This page could not load</h1>
        <p className="body-copy mt-3">
          This screen ran into an unexpected problem. Your session, wallets, and scheduled mints are
          unaffected. Try loading it again, or return to a familiar page.
        </p>
        <Note tone="danger" role="alert" className="mt-5">
          <strong>What happened</strong>
          <span className="mt-1 block">{error.message || 'An unexpected error occurred.'}</span>
          {error.digest ? (
            <span className="mt-1 block font-mono text-[10.5px] text-[var(--text-muted)]">
              Reference: {error.digest}
            </span>
          ) : null}
        </Note>
        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={reset}>
            Try again
          </button>
          <Link className="btn btn-secondary" href="/app">
            Resolve a drop
          </Link>
          <Link className="btn btn-ghost" href="/app/jobs">
            Scheduled mints
          </Link>
        </div>
      </Window>
    </AppShell>
  );
}
