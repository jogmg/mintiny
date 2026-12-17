import type { Metadata } from 'next';
import { SiteHeader } from '@/components/site-header';
import { AppShell, Note, PageHeader, Window } from '@/components/ui';
import { WalletPanel } from '@/components/wallet-panel';

export const metadata: Metadata = {
  title: 'Connect wallet',
  description: 'Sign in to Mintiny with Ethereum (SIWE).',
};

const steps = [
  ['01', 'The API issues a single-use nonce for your address.'],
  ['02', 'Your wallet signs a message bound to the Mintiny domain and URI.'],
  ['03', 'The API verifies domain, URI, nonce, expiry, and signature.'],
  ['04', 'A short-lived access token and rotating refresh session are created.'],
];

export default function ConnectPage() {
  return (
    <main className="min-h-screen">
      <SiteHeader />

      <AppShell>
        <PageHeader
          back={{ href: '/', label: 'Back to overview' }}
          eyebrow="Sign in"
          title="Prove the wallet, not a password"
          description="Mintiny uses Sign-In with Ethereum (EIP-4361). Your wallet signs a domain-bound message; the API verifies it, creates a session, and sets host-only cookies. No email, no password, and no private key ever reaches the server."
        />

        <div className="mt-8 grid items-start gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <WalletPanel />

          <aside className="grid gap-5">
            <Window title="Sign-in trace" meta="4 steps">
              <ol className="m-0 grid list-none gap-4 p-0">
                {steps.map(([number, text]) => (
                  <li key={number} className="flex gap-3 text-sm">
                    <span className="step-number shrink-0" aria-hidden="true">
                      {number}
                    </span>
                    <span className="leading-relaxed text-[var(--text-muted)]">{text}</span>
                  </li>
                ))}
              </ol>
            </Window>

            <Window title="Custody, clearly" meta="Policy">
              <ul className="m-0 grid list-none gap-3 p-0 text-sm leading-relaxed text-[var(--text-muted)]">
                <li>
                  <strong className="text-[var(--text)]">Mint now</strong> can use your external
                  wallet. Mintiny never holds the key.
                </li>
                <li>
                  <strong className="text-[var(--text)]">Scheduled jobs</strong> need a vault wallet
                  because the bot cannot ask you to sign at 3 a.m.
                </li>
                <li>
                  <strong className="text-[var(--text)]">Chat is never key material.</strong> Bots
                  reject and delete pasted private keys or seed phrases.
                </li>
              </ul>
            </Window>

            <Note tone="muted">
              The API contract is versioned at <code className="mono-chip">/v1</code>. Session
              cookies are HttpOnly and host-only, and become Secure and SameSite=Lax in production.
            </Note>
          </aside>
        </div>
      </AppShell>
    </main>
  );
}
