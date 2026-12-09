import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';

export default function NotFound() {
  return (
    <main className="min-h-screen">
      <SiteHeader />
      <div className="mx-auto flex w-full max-w-3xl flex-col items-start px-6 py-24">
        <p className="text-brand text-xs font-semibold tracking-[0.18em] uppercase">404</p>
        <h1 className="mt-2 text-4xl font-bold tracking-tight">That page is not minted</h1>
        <p className="text-muted mt-3">
          The route does not exist yet. Phase 0 ships the shell and sign-in; drop pages and jobs
          come next.
        </p>
        <Link className="btn btn-primary mt-8" href="/">
          Back to overview
        </Link>
      </div>
    </main>
  );
}
