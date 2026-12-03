import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';
import { WalletPanel } from '@/components/wallet-panel';

export const metadata: Metadata = {
  title: 'Connect wallet',
  description: 'Sign in to Mintiny with Ethereum (SIWE).',
};

export default function ConnectPage() {
  return (
    <main className="min-h-screen">
      <SiteHeader />

      <div className="mx-auto w-full max-w-5xl px-6 py-12 sm:py-16">
        <Link className="text-muted hover:text-ink text-sm" href="/">
          ← Back to overview
        </Link>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <p className="text-brand text-xs font-semibold tracking-[0.18em] uppercase">Sign in</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
              Prove the wallet, not a password
            </h1>
            <p className="text-muted mt-4 max-w-2xl leading-relaxed">
              Mintiny uses Sign-In with Ethereum (EIP-4361). Your wallet signs a domain-bound message;
              the API verifies it, creates a session, and sets host-only cookies. No email, no
              password, and no private key ever reaches the server.
            </p>

            <div className="mt-8">
              <WalletPanel />
            </div>
          </div>

          <aside className="space-y-4">
            <div className="card p-6">
              <h2 className="text-sm font-semibold">What happens on sign-in</h2>
              <ol className="mt-4 space-y-4">
                {[
                  ['1', 'The API issues a single-use nonce for your address.'],
                  ['2', 'Your wallet signs a message bound to the Mintiny domain and URI.'],
                  ['3', 'The API verifies domain, URI, nonce, expiry, and signature.'],
                  ['4', 'A short-lived access token and rotating refresh session are created.'],
                ].map(([number, text]) => (
                  <li key={number} className="flex gap-3 text-sm">
                    <span className="bg-surface-muted text-muted grid h-6 w-6 shrink-0 place-items-center rounded-md text-xs font-semibold">
                      {number}
                    </span>
                    <span className="text-muted leading-relaxed">{text}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="card p-6">
              <h2 className="text-sm font-semibold">Custody, clearly</h2>
              <ul className="text-muted mt-3 space-y-2 text-sm leading-relaxed">
                <li>
                  <strong className="text-ink">Mint now</strong> can use your external wallet. Mintiny
                  never holds the key.
                </li>
                <li>
                  <strong className="text-ink">Scheduled jobs</strong> need a vault wallet because the
                  bot cannot ask you to sign at 3 a.m.
                </li>
                <li>
                  <strong className="text-ink">Chat is never key material.</strong> Bots reject and
                  delete pasted private keys or seed phrases.
                </li>
              </ul>
            </div>

            <div className="border-line rounded-xl border border-dashed p-5">
              <p className="text-muted text-xs leading-relaxed">
                This Phase 0 build exercises the full sign-in path. Drop resolution, quotes, and mint
                execution arrive in later phases; the API contract is already versioned at{' '}
                <code className="text-ink">/v1</code>.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
