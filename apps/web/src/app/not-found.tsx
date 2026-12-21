import { AppHeader } from '@/components/app-header';
import { AppShell, Window } from '@/components/ui';
import Link from 'next/link';
import { LuArrowLeft } from 'react-icons/lu';

export default function NotFound() {
  return (
    <main className="min-h-screen">
      <AppHeader />
      <AppShell narrow>
        <Link className="back-link" href="/app">
          <LuArrowLeft aria-hidden="true" /> Resolve another drop
        </Link>
        <div className="mt-5">
          <p className="eyebrow text-brand">404 · Drop lookup</p>
          <h1 className="page-title mt-2">We couldn&apos;t find that drop</h1>
        </div>
        <Window title="Lookup result" meta="NOT FOUND" className="page-enter mt-6">
          <p className="body-copy text-sm">
            No collection was found at that link or contract address. Check that the address is
            correct. If you entered a contract address, make sure the selected chain matches where
            the collection is deployed, or paste the collection&apos;s OpenSea link instead.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link className="btn btn-primary" href="/app">
              Resolve another drop
            </Link>
          </div>
        </Window>
      </AppShell>
    </main>
  );
}
