import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';
import { AppShell, Window } from '@/components/ui';

export default function NotFound() {
  return (
    <main className="min-h-screen">
      <SiteHeader />
      <AppShell narrow>
        <Window title="Route lookup" meta="404" className="page-enter mt-6 sm:mt-14">
          <p className="eyebrow text-brand">404</p>
          <h1 className="page-title mt-2">That page is not minted</h1>
          <p className="body-copy mt-3">
            This route does not exist. Head back to the mint desk to resolve a drop, review
            scheduled jobs, or manage your wallet.
          </p>
          <div className="mt-7 flex flex-wrap gap-2">
            <Link className="btn btn-primary" href="/">
              Back to overview
            </Link>
            <Link className="btn btn-secondary" href="/app/drop">
              Resolve a drop
            </Link>
          </div>
        </Window>
      </AppShell>
    </main>
  );
}
