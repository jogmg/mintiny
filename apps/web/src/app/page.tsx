import Link from 'next/link';
import { LuArrowRight } from 'react-icons/lu';
import { HeroTerminal } from '@/components/hero-terminal';
import { SiteHeader } from '@/components/site-header';
import { StatStrip, Window } from '@/components/ui';

const surfaces = [
  {
    name: 'Web',
    tag: 'Primary',
    description:
      'Paste a collection link, review every stage, and mint with your own wallet or a vault wallet.',
    points: ['Browser wallets', 'Stage timelines and wallet checks', 'Live job progress'],
  },
  {
    name: 'Discord',
    tag: 'Chat',
    description:
      'Look up drops, check wallets, and schedule mints with simple commands. Sensitive steps open through secure links.',
    points: ['Simple slash commands', 'Buttons and forms', 'Direct-message receipts'],
  },
  {
    name: 'Telegram',
    tag: 'Chat',
    description:
      'Send a collection link and get the same drop card. Inline buttons keep the next step within reach.',
    points: ['Share a link to start', 'Inline buttons', 'Guided setup links'],
  },
];

const steps = [
  {
    title: 'Paste a link or contract',
    body: 'Paste an OpenSea, SeaDrop, Scatter, Manifold, or Zora link, or a contract address. Mintiny finds the drop and reads its stages.',
  },
  {
    title: 'See each mint stage',
    body: 'Review prices, allowlist windows, supply, and limits in one place. When data is incomplete, Mintiny says so clearly.',
  },
  {
    title: 'Check before you send',
    body: 'Mintiny runs a practice mint first. If it would fail, the send is blocked; if the price changes, protection catches it before anything is sent.',
  },
  {
    title: 'Mint now or schedule',
    body: 'Use your own wallet to mint now, or a vault wallet for scheduled mints that can run while you are offline. Scheduled mints keep their progress even if the app restarts.',
  },
];

const quickLinks = [
  { href: '/app', label: 'Resolve drop' },
  { href: '/app/jobs', label: 'Jobs' },
  { href: '/app/notifications', label: 'Notifications' },
  { href: '/#how', label: 'How it works' },
];

export default function HomePage() {
  return (
    <main className="min-h-screen">
      <SiteHeader />

      <section className="hero">
        <div className="page-wrap hero-grid">
          <div>
            <span className="badge badge-soft hero-eyebrow">Web · Discord · Telegram</span>

            <h1 className="display-title mt-6 text-balance">
              One mint engine.
              <span className="hero-title-accent">Every surface.</span>
            </h1>

            <p className="hero-copy mt-6">
              Mintiny helps you find a drop, review its stages, and mint from the web, Discord, or
              Telegram. The same engine, wallet vault, and scheduler power every surface.
            </p>

            <div className="hero-actions mt-7">
              <Link className="btn btn-primary btn-lg" href="/app">
                Resolve a drop <LuArrowRight className="inline-icon" aria-hidden="true" />
              </Link>
            </div>

            <ul className="hero-points mt-5">
              <li>One shared engine</li>
              <li>Checks before every send</li>
              <li>Private keys stay out of chat</li>
            </ul>

            <StatStrip
              className="mt-5"
              items={[
                { label: 'Chains', value: '12', title: '12 supported chains' },
                { label: 'Shared engine', value: '1', title: 'One engine behind every surface' },
                { label: 'Surfaces', value: '3', title: 'Web, Discord, and Telegram' },
              ]}
            />
          </div>

          <div className="hero-art" aria-hidden="true">
            <div className="hero-terminal-wrap">
              <HeroTerminal />
              <span className="hero-coin">
                MINTED
                <br />
                OUT
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="page-wrap pt-6">
        <nav className="quick-links" aria-label="Quick links">
          {quickLinks.map((link) => (
            <Link key={link.href} className="quick-link" href={link.href}>
              <span>{link.label}</span>
              <span className="quick-link-arrow" aria-hidden="true">
                <LuArrowRight />
              </span>
            </Link>
          ))}
        </nav>
      </div>

      <section id="surfaces" className="page-wrap section-block">
        <div className="section-head">
          <div>
            <p className="eyebrow text-brand">Surfaces</p>
            <h2 className="section-title mt-2">Start where you already are</h2>
            <p className="section-copy">
              Web, Discord, and Telegram share one engine and one guided flow. Only the way it looks
              changes.
            </p>
          </div>
          <span className="badge badge-muted">3 surfaces · 1 engine</span>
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
              <p className="eyebrow text-brand">How it works</p>
              <h2 className="section-title mt-2">Every mint is checked before it is sent</h2>
              <p className="section-copy">
                Before sending a mint, Mintiny runs a practice mint. If it would fail, the send is
                stopped. It also rechecks the price and stage before sending, so an old quote cannot
                make you overpay.
              </p>
            </div>
            <span className="badge badge-brand">4 checks before sending</span>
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
        </div>
      </section>

      <section className="page-wrap section-block">
        <div className="cta-band">
          <div className="min-w-0 max-w-xl">
            <p className="eyebrow text-brand">Open the app</p>
            <h2 className="section-title mt-2 text-[clamp(24px,3vw,34px)]">Ready to mint?</h2>
            <p className="section-copy mt-3">
              Open the app to resolve a drop and review its stages, price, and timing. Connect your
              wallet there when you are ready to mint.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link className="btn btn-primary btn-lg" href="/app">
              Open the app <LuArrowRight className="inline-icon" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      <footer className="site-footer">
        <div className="page-wrap site-footer-inner">
          <p className="m-0">Mintiny · one mint engine, every surface.</p>
          <p className="m-0">© {new Date().getFullYear()} Mintiny. All rights reserved.</p>
        </div>
      </footer>
    </main>
  );
}
