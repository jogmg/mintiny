import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Key export',
  robots: { index: false, follow: false, nocache: true },
};

export default function ExportLandingPage() {
  return (
    <main className="min-h-screen">
      <div className="mx-auto w-full max-w-2xl px-6 py-12 sm:py-16">
        <Link className="text-muted hover:text-ink text-sm" href="/connect">
          ← Back to wallet
        </Link>

        <div className="card mt-8 p-6 sm:p-8">
          <p className="text-brand text-xs font-semibold tracking-[0.18em] uppercase">Key export</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
            Start an export from your wallet
          </h1>
          <p className="text-muted mt-4 text-sm leading-relaxed">
            Vault key exports open through a short-lived, single-use link. Sign in, open the wallet
            panel, and choose <strong className="text-ink">Export</strong> on the vault wallet you
            need. Mintiny asks for a fresh signature and records an audit event.
          </p>
          <Link className="btn btn-primary mt-6 w-full" href="/connect">
            Go to wallet
          </Link>
        </div>
      </div>
    </main>
  );
}
