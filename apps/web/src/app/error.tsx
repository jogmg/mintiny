'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { SiteHeader } from '@/components/site-header';
import { AppShell, Note, Window } from '@/components/ui';

export default function RootError({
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
    <main className="min-h-screen">
      <SiteHeader />
      <AppShell narrow>
        <Window title="System fault" meta="ERROR" className="page-enter mt-6 sm:mt-14">
          <p className="eyebrow text-brand">Error</p>
          <h1 className="page-title mt-2">Something went wrong on this screen</h1>
          <p className="body-copy mt-3">
            The page failed while rendering. Your session and scheduled jobs are unaffected. Try
            again, or return to the mint desk.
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
            <Link className="btn btn-secondary" href="/">
              Back to overview
            </Link>
            <Link className="btn btn-ghost" href="/app/drop">
              Resolve a drop
            </Link>
          </div>
        </Window>
      </AppShell>
    </main>
  );
}
