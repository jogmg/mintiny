import Link from 'next/link';
import { LuArrowRight } from 'react-icons/lu';
import { ConnectWalletButton } from '@/components/connect-wallet';
import { SiteHeader } from '@/components/site-header';
import { Note, StatStrip, Window } from '@/components/ui';

const surfaces = [
  {
    name: 'Web',
    tag: 'Primary',
    description:
      'Paste a collection link, inspect every stage, quote the mint, and confirm with your own wallet or a vault wallet.',
    points: ['Injected + WalletConnect', 'Stage timelines and eligibility', 'Live job progress'],
  },
  {
    name: 'Discord',
    tag: 'Gateway',
    description:
      'Look up drops, check wallets, and schedule mints with slash commands. Secure links handle anything sensitive.',
    points: ['Slash commands', 'Buttons and modals', 'DM receipts'],
  },
  {
    name: 'Telegram',
    tag: 'Long poll',
    description:
      'Send a bare collection link and get the same drop card. Inline keyboards keep the flow short.',
    points: ['Bare-link detection', 'Inline keyboards', 'Deep-link onboarding'],
  },
];

const steps = [
  {
    title: 'Paste a link or contract',
    body: 'OpenSea, Seadrop, Scatter, Manifold, Zora, or a plain ERC-721/1155 address — one parser handles the shapes.',
  },
  {
    title: 'See the real stages',
    body: 'Normalized drop and stage data, prices in wei, allowlist windows, supply, and a capability label when data is best effort.',
  },
  {
    title: 'Simulate before signing',
    body: 'Every standard mint is simulated. A revert blocks the send, and price protection re-checks before broadcast.',
  },
  {
    title: 'Mint now or schedule',
    body: 'Use an external wallet for mint-now, or a vault wallet for offline jobs. Jobs are durable and replay from MongoDB.',
  },
];

const quickLinks: { href: string; label: string; connectedLabel?: string; connect?: boolean }[] = [
  { href: '/app/drop', label: 'Resolve a drop' },
  { href: '/app/jobs', label: 'Scheduled mints' },
  { href: '/app/notifications', label: 'Notifications' },
  { href: '/app', label: 'Connect wallet', connectedLabel: 'Connected', connect: true },
];

const traceLines = [
  { time: '11:42:01', text: '$ resolve opensea.io/collection/…' },
  { time: '11:42:02', text: '✓ 4 stages normalized', ok: true },
  { time: '11:42:02', text: '$ simulate stage 2 · qty 1' },
  { time: '11:42:03', text: '✓ simulation ok · no revert', ok: true },
  { time: '11:42:03', text: '$ protect price · auto-lock' },
  { time: '11:42:03', text: '✓ quote locked · dispatch ready', ok: true },
];

export default function HomePage() {
  return (
    <main className="min-h-screen">
      <SiteHeader />

      <section className="hero">
        <div className="page-wrap hero-grid">
          <div>
            <span className="badge badge-soft hero-eyebrow">
              <span className="badge-dot text-success" aria-hidden="true" />
              Phase 0 foundations · sign-in live
            </span>

            <h1 className="display-title mt-6 text-balance">
              One mint engine.
              <span className="hero-title-accent">Every surface.</span>
            </h1>

            <p className="hero-copy mt-6">
              Mintiny plans, simulates, and executes NFT mints from the web, Discord, and Telegram.
              The same engine, wallet vault, and job scheduler sit behind every surface.
            </p>

            <div className="hero-actions mt-7">
              <Link className="btn btn-primary btn-lg" href="/app/drop">
                Resolve a drop <LuArrowRight className="inline-icon" aria-hidden="true" />
              </Link>
              <ConnectWalletButton className="btn btn-secondary btn-lg">
                Connect and sign in
              </ConnectWalletButton>
              <a className="btn btn-ghost btn-lg" href="#how">
                See how it works
              </a>
            </div>

            <ul className="hero-points mt-7">
              <li>One shared API</li>
              <li>Simulation blocks reverts</li>
              <li>No keys in chat</li>
            </ul>

            <StatStrip
              className="mt-9"
              items={[
                { label: 'Chains', value: '12', title: '12 chains in the registry' },
                { label: 'Shared engine', value: '1', title: 'One shared mint engine' },
                { label: 'Surfaces', value: '3', title: 'Three surfaces at launch' },
                { label: 'Keys in chat', value: '0', title: 'Zero private keys in chat' },
              ]}
            />
          </div>

          <div className="hero-art" aria-hidden="true">
            <div className="hero-terminal-wrap">
              <Window
                title="mint-engine.log"
                meta="TRACE"
                className="hero-terminal"
                tight
              >
                {traceLines.map((line) => (
                  <div className="terminal-line" key={`${line.time}-${line.text}`}>
                    <span className="terminal-time">{line.time}</span>
                    <span className={line.ok ? 'terminal-ok' : undefined}>{line.text}</span>
                  </div>
                ))}
              </Window>
              <span className="hero-coin">
                SIM
                <br />
                OK
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="page-wrap pt-6">
        <nav className="quick-links" aria-label="Quick links">
          {quickLinks.map((link) => {
            const content = (
              <>
                <span>{link.label}</span>
                <span className="quick-link-arrow" aria-hidden="true">
                  <LuArrowRight />
                </span>
              </>
            );

            return link.connect ? (
              <ConnectWalletButton
                key={link.href}
                className="quick-link quick-link-button"
                connectedLabel={
                  <>
                    <span>{link.connectedLabel ?? link.label}</span>
                    <span className="quick-link-arrow" aria-hidden="true">
                      <LuArrowRight />
                    </span>
                  </>
                }
              >
                {content}
              </ConnectWalletButton>
            ) : (
              <Link key={link.href} className="quick-link" href={link.href}>
                {content}
              </Link>
            );
          })}
        </nav>
      </div>

      <section id="surfaces" className="page-wrap section-block">
        <div className="section-head">
          <div>
            <p className="eyebrow text-brand">Surfaces</p>
            <h2 className="section-title mt-2">Start where you already are</h2>
            <p className="section-copy">
              Web and bots share one API and one conversation layer. Only the renderer changes.
            </p>
          </div>
          <span className="badge badge-muted">3 renderers · 1 engine</span>
        </div>

        <div className="surface-grid">
          {surfaces.map((surface) => (
            <Window
              key={surface.name}
              as="article"
              title={surface.name}
              meta={surface.tag}
              className="surface-card"
            >
              <p className="m-0 text-sm leading-relaxed text-[var(--text-muted)]">
                {surface.description}
              </p>
              <ul className="surface-card-points">
                {surface.points.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </Window>
          ))}
        </div>
      </section>

      <section id="how" className="border-y-2 border-[var(--border)] bg-[var(--surface)]">
        <div className="page-wrap section-block">
          <div className="section-head">
            <div>
              <p className="eyebrow text-brand">Pipeline</p>
              <h2 className="section-title mt-2">Simulation is not optional</h2>
              <p className="section-copy">
                A failed simulation blocks the send. The engine also re-checks price and stage state
                at build time, so a stale quote cannot quietly overpay.
              </p>
            </div>
            <span className="badge badge-brand">4 checks before broadcast</span>
          </div>

          <ol className="step-grid m-0 list-none p-0">
            {steps.map((step, index) => (
              <li key={step.title} className="step-card">
                <span className="step-number" aria-hidden="true">
                  0{index + 1}
                </span>
                <h3 className="step-card-title mt-1">{step.title}</h3>
                <p className="step-card-body">{step.body}</p>
              </li>
            ))}
          </ol>

          <Note tone="warning" className="mt-7">
            <strong>Scheduling is host-bound.</strong> On the Instabox Free plan the machine pauses
            when idle and caps each run, so long-lead jobs are labelled best effort. Real jobs need
            an always-on host.
          </Note>
        </div>
      </section>

      <section className="page-wrap section-block">
        <div className="cta-band">
          <div className="min-w-0 max-w-xl">
            <p className="eyebrow text-brand">Open the desk</p>
            <h2 className="section-title mt-2 text-[clamp(24px,3vw,34px)]">Try the foundations</h2>
            <p className="section-copy mt-3">
              Sign in with a wallet, confirm the session survives a refresh, and watch the API
              report Mongo, Redis, and RPC health from one endpoint.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ConnectWalletButton className="btn btn-primary btn-lg">
              Open wallet connect
            </ConnectWalletButton>
            <Link className="btn btn-secondary btn-lg" href="/app/drop">
              Resolve a drop
            </Link>
          </div>
        </div>
      </section>

      <footer className="site-footer">
        <div className="page-wrap site-footer-inner">
          <p className="m-0">Mintiny · one mint engine, every surface.</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Link className="hover:text-[var(--text)]" href="/app/drop">
              Resolve
            </Link>
            <Link className="hover:text-[var(--text)]" href="/app/jobs">
              Jobs
            </Link>
            <ConnectWalletButton className="connect-link hover:text-[var(--text)]">
              Wallet
            </ConnectWalletButton>
            <span>
              API health: <code className="mono-chip">/api/health</code>
            </span>
          </div>
        </div>
      </footer>
    </main>
  );
}
