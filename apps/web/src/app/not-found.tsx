import { SiteHeader } from '@/components/site-header';
import { AppShell, Window } from '@/components/ui';
import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="min-h-screen">
      <SiteHeader />
      <AppShell narrow>
        <Window title="Page lookup" meta="404" className="page-enter mt-6 sm:mt-14">
          <p className="eyebrow text-brand">404</p>
          <h1 className="page-title mt-2">Page not found</h1>
          <p className="body-copy mt-3">
            The link may be broken, or the page may have moved. Return back home or to the resolve a
            drop page to continue using Mintiny.
          </p>
          <div className="mt-7 flex flex-wrap gap-2">
            <Link className="btn btn-primary" href="/">
              Back to home
            </Link>
            <Link className="btn btn-secondary" href="/app">
              Resolve a drop
            </Link>
          </div>
        </Window>
      </AppShell>
    </main>
  );
}
