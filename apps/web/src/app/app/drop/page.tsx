import type { Metadata } from 'next';
import { ResolveForm } from '@/components/resolve-form';
import { SiteHeader } from '@/components/site-header';
import { AppShell, PageHeader, Window } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Resolve a drop',
  description:
    'Paste an OpenSea collection link or a contract address and inspect the normalized drop stages.',
};

const features = [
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
];

export default function DropLookupPage() {
  return (
    <main className="min-h-screen">
      <SiteHeader />

      <AppShell>
        <PageHeader
          back={{ href: '/', label: 'Back to overview' }}
          eyebrow="Resolve"
          title="Paste a collection link or contract"
          description="Mintiny reads the collection metadata and normalizes the public, allowlist, and gated stages into one shape. On-chain SeaDrop data is used when the collection exposes it; otherwise the resolver falls back to generic contract probes and labels the result."
        />

        <Window
          title="Drop resolver"
          meta="POST /v1/collections/resolve"
          className="page-enter mt-8"
        >
          <ResolveForm />
        </Window>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {features.map((item, index) => (
            <Window key={item.title} as="article" title={item.title} meta={`0${index + 1}`} tight>
              <p className="m-0 text-[13px] leading-relaxed text-[var(--text-muted)]">{item.body}</p>
            </Window>
          ))}
        </div>
      </AppShell>
    </main>
  );
}
