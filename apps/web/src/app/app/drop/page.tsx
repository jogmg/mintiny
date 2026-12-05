import type { Metadata } from 'next';
import Link from 'next/link';
import { ResolveForm } from '@/components/resolve-form';
import { SiteHeader } from '@/components/site-header';

export const metadata: Metadata = {
  title: 'Resolve a drop',
  description:
    'Paste an OpenSea collection link or a contract address and inspect the normalized drop stages.',
};

export default function DropLookupPage() {
  return (
    <main className="min-h-screen">
      <SiteHeader />

      <div className="mx-auto w-full max-w-4xl px-6 py-12 sm:py-16">
        <Link className="text-muted hover:text-ink text-sm" href="/">
          ← Back to overview
        </Link>

        <div className="mt-8 max-w-2xl">
          <p className="text-brand text-xs font-semibold tracking-[0.18em] uppercase">Resolve</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
            Paste a collection link or contract
          </h1>
          <p className="text-muted mt-4 leading-relaxed">
            Mintiny reads the collection metadata and normalizes the public, allowlist, and gated
            stages into one shape. On-chain SeaDrop data is used when the collection exposes it;
            otherwise the resolver falls back to generic contract probes and labels the result.
          </p>
        </div>

        <div className="card mt-8 p-6 sm:p-8">
          <ResolveForm />
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          {[
            {
              title: 'OpenSea first',
              body: 'Collection, asset, and item URLs resolve their chain and contract through the OpenSea REST v2 client.',
            },
            {
              title: 'On-chain stages',
              body: 'SeaDrop public drops, allowlists, signers, and token gates are read directly from the contract.',
            },
            {
              title: 'Honest labels',
              body: 'Results are marked verified, best effort, or experimental so a fallback never looks authoritative.',
            },
          ].map((item) => (
            <div key={item.title} className="card p-5">
              <h2 className="text-sm font-semibold">{item.title}</h2>
              <p className="text-muted mt-2 text-sm leading-relaxed">{item.body}</p>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
