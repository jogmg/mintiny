import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';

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

export default function HomePage() {
  return (
    <main className="min-h-screen">
      <SiteHeader />

      <section className="relative overflow-hidden">
        <div className="hero-glow pointer-events-none absolute inset-0" aria-hidden="true" />
        <div
          className="grid-lines pointer-events-none absolute inset-0 opacity-60"
          aria-hidden="true"
        />
        <div className="relative mx-auto w-full max-w-6xl px-6 pt-20 pb-16 sm:pt-28 sm:pb-24">
          <span className="pill text-muted inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium">
            <span className="bg-success h-1.5 w-1.5 rounded-full" aria-hidden="true" />
            Phase 0 foundations · sign-in live
          </span>

          <h1 className="mt-6 max-w-3xl text-5xl font-black tracking-tight text-balance sm:text-6xl">
            One mint engine.
            <span className="text-brand block">Every surface.</span>
          </h1>

          <p className="text-muted mt-6 max-w-2xl text-lg leading-relaxed">
            Mintiny plans, simulates, and executes NFT mints from the web, Discord, and Telegram.
            The same engine, wallet vault, and job scheduler sit behind every surface.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link className="btn btn-primary" href="/app/drop">
              Resolve a drop
            </Link>
            <Link className="btn btn-secondary" href="/connect">
              Connect and sign in
            </Link>
            <a className="btn btn-secondary" href="#how">
              See how it works
            </a>
          </div>

          <dl className="mt-14 grid max-w-3xl grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              ['11', 'chains in the registry'],
              ['1', 'shared mint engine'],
              ['3', 'surfaces at launch'],
              ['0', 'private keys in chat'],
            ].map(([value, label]) => (
              <div key={label} className="card px-4 py-4">
                <dt className="text-2xl font-bold">{value}</dt>
                <dd className="text-muted mt-1 text-xs leading-snug">{label}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section id="surfaces" className="mx-auto w-full max-w-6xl px-6 py-16">
        <div className="max-w-2xl">
          <p className="text-brand text-xs font-semibold tracking-[0.18em] uppercase">Surfaces</p>
          <h2 className="mt-2 text-3xl font-bold tracking-tight">Start where you already are</h2>
          <p className="text-muted mt-3">
            Web and bots share one API and one conversation layer. Only the renderer changes.
          </p>
        </div>

        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {surfaces.map((surface) => (
            <article key={surface.name} className="card flex flex-col p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold">{surface.name}</h3>
                <span className="pill text-muted px-2.5 py-1 text-[11px] font-medium">
                  {surface.tag}
                </span>
              </div>
              <p className="text-muted mt-3 flex-1 text-sm leading-relaxed">
                {surface.description}
              </p>
              <ul className="mt-5 space-y-2">
                {surface.points.map((point) => (
                  <li key={point} className="text-muted flex items-start gap-2 text-sm">
                    <span className="text-brand mt-0.5" aria-hidden="true">
                      +
                    </span>
                    {point}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section id="how" className="border-line border-y">
        <div className="mx-auto w-full max-w-6xl px-6 py-16">
          <div className="max-w-2xl">
            <p className="text-brand text-xs font-semibold tracking-[0.18em] uppercase">Pipeline</p>
            <h2 className="mt-2 text-3xl font-bold tracking-tight">Simulation is not optional</h2>
            <p className="text-muted mt-3">
              A failed simulation blocks the send. The engine also re-checks price and stage state
              at build time, so a stale quote cannot quietly overpay.
            </p>
          </div>

          <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((step, index) => (
              <li key={step.title} className="card p-5">
                <span className="bg-brand text-on-brand grid h-7 w-7 place-items-center rounded-md text-xs font-bold">
                  {index + 1}
                </span>
                <h3 className="mt-4 text-sm font-semibold">{step.title}</h3>
                <p className="text-muted mt-2 text-sm leading-relaxed">{step.body}</p>
              </li>
            ))}
          </ol>

          <div className="border-warning/40 bg-warning/10 mt-8 rounded-xl border p-4">
            <p className="text-sm">
              <strong>Scheduling is host-bound.</strong> On the Instabox Free plan the machine
              pauses when idle and caps each run, so long-lead jobs are labelled best effort. Real
              jobs need an always-on host.
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-6xl px-6 py-16">
        <div className="card flex flex-col items-start justify-between gap-6 p-8 md:flex-row md:items-center">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Try the foundations</h2>
            <p className="text-muted mt-2 max-w-xl text-sm">
              Sign in with a wallet, confirm the session survives a refresh, and watch the API
              report Mongo, Redis, and RPC health from one endpoint.
            </p>
          </div>
          <Link className="btn btn-primary shrink-0" href="/connect">
            Open wallet connect
          </Link>
        </div>
      </section>

      <footer className="border-line border-t">
        <div className="text-muted mx-auto flex w-full max-w-6xl flex-col gap-2 px-6 py-8 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p>Mintiny · one mint engine, every surface.</p>
          <p>
            API health: <code>/api/health</code> · scheduler mode is reported there
          </p>
        </div>
      </footer>
    </main>
  );
}
