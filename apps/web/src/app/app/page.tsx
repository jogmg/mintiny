import { AppHeader } from '@/components/app-header';
import { ResolveForm } from '@/components/resolve-form';
import { AppShell, PageHeader, Window } from '@/components/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Resolve a drop',
  description:
    "Paste an OpenSea link or contract address to see a drop's mint stages, prices, and timing.",
};

const features = [
  {
    title: 'OpenSea links',
    body: 'Paste a collection, asset, or item link from OpenSea and Mintiny will find the drop for you.',
  },
  {
    title: 'Contract details',
    body: 'Mintiny reads the contract directly for public mints, allowlists, and gated stages.',
  },
  {
    title: 'Clear confidence labels',
    body: 'Every result shows whether its data is verified, best effort, or experimental, so an estimate never looks certain.',
  },
];

export default function DropLookupPage() {
  return (
    <main className="min-h-screen">
      <AppHeader />

      <AppShell>
        <PageHeader
          back={{ href: '/', label: 'Back to home' }}
          eyebrow="Resolve Drop"
          title="Paste a collection link or contract"
          description="Paste a collection link or contract address to see a drop's mint stages, prices, and timing in one place. Mintiny uses what the collection publishes on-chain and clearly marks any details that are estimated or incomplete."
        />

        <Window title="Look up a drop" meta="LINK · CONTRACT" className="page-enter mt-8">
          <ResolveForm />
        </Window>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {features.map((item, index) => (
            <Window key={item.title} as="article" title={item.title} meta={`0${index + 1}`} tight>
              <p className="m-0 text-[13px] leading-relaxed text-[var(--text-muted)]">
                {item.body}
              </p>
            </Window>
          ))}
        </div>
      </AppShell>
    </main>
  );
}
