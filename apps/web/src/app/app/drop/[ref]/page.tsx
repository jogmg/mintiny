import type { Metadata } from 'next';
import Link from 'next/link';
import { cache } from 'react';
import { formatUnits } from 'viem';
import { SiteHeader } from '@/components/site-header';
import type { CollectionResponse, StageStatus, StageView } from '@/lib/collections';
import { getDropForRef } from '@/lib/server-collections';
import { Countdown } from '@/components/countdown';
import { EligibilityPanel } from '@/components/eligibility-panel';

const loadDrop = cache(getDropForRef);

interface PageProps {
  params: Promise<{ ref: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { ref } = await params;

  try {
    const data = await loadDrop(ref);
    const description =
      data.collection.description ?? `${data.collection.name} on ${data.collection.chain}`;

    return {
      title: data.collection.name,
      description,
      openGraph: {
        title: `${data.collection.name} · Mintiny`,
        description,
        ...(data.collection.image
          ? { images: [{ url: data.collection.image, alt: data.collection.name }] }
          : {}),
      },
    };
  } catch {
    return {
      title: 'Drop not found',
      description: 'This collection could not be resolved.',
    };
  }
}

export default async function DropPage({ params }: PageProps) {
  const { ref } = await params;

  let data: CollectionResponse | null = null;
  let error: string | null = null;

  try {
    data = await loadDrop(ref);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Could not resolve this drop.';
  }

  if (!data) {
    return (
      <main className="min-h-screen">
        <SiteHeader />
        <div className="mx-auto w-full max-w-3xl px-6 py-16">
          <Link className="text-muted hover:text-ink text-sm" href="/app/drop">
            ← Try another drop
          </Link>
          <div className="card mt-8 border-warning/40 bg-warning/10 p-6">
            <h1 className="text-lg font-semibold">Could not resolve this drop</h1>
            <p className="text-muted mt-2 text-sm">{error ?? 'The collection was not found.'}</p>
            <p className="text-muted mt-3 text-sm">
              Check the link, or paste the contract address with its chain, for example
              <code className="mx-1 rounded bg-black/10 px-1.5 py-0.5 text-xs">0x… on base</code>.
            </p>
          </div>
        </div>
      </main>
    );
  }

  const { collection, drop } = data;
  const socials = Object.entries(collection.socials).filter((entry): entry is [string, string] =>
    Boolean(entry[1]),
  );

  return (
    <main className="min-h-screen">
      <SiteHeader />

      <div className="mx-auto w-full max-w-6xl px-6 py-12 sm:py-16">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link className="text-muted hover:text-ink text-sm" href="/app/drop">
            ← Resolve another drop
          </Link>
          <div className="flex items-center gap-2">
            <Link
              className="btn btn-ghost px-3 py-2 text-xs"
              href={`/share/drop/${encodeURIComponent(ref)}`}
            >
              Public share card
            </Link>
            <span
              className={`pill px-3 py-1 text-xs font-medium ${capabilityClass(data.capability)}`}
            >
              {capabilityLabel(data.capability)}
            </span>
          </div>
        </div>

        {data.degraded ? (
          <div className="border-warning/40 bg-warning/10 mt-6 rounded-xl border p-4 text-sm">
            <strong>Best-effort data.</strong> Some stage details come from on-chain probes or a
            fallback source. Verify the price and window before minting.
          </div>
        ) : null}

        <section className="mt-6 grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="card p-6 sm:p-8">
            <div className="flex flex-col gap-5 sm:flex-row">
              <div className="bg-surface-muted border-line grid h-32 w-32 shrink-0 place-items-center overflow-hidden rounded-xl border">
                {collection.image ? (
                  <img
                    src={collection.image}
                    alt={`${collection.name} artwork`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-2xl font-black">{collection.name.slice(0, 2)}</span>
                )}
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-bold tracking-tight">{collection.name}</h1>
                  {collection.verified ? (
                    <span className="pill bg-success/15 text-success px-2 py-0.5 text-[11px]">
                      Verified
                    </span>
                  ) : null}
                </div>

                <p className="text-muted mt-1 text-sm capitalize">
                  {collection.chain} · {collection.platform} ·{' '}
                  <span className="font-mono">{shortAddress(collection.contract)}</span>
                </p>

                {collection.description ? (
                  <p className="text-muted mt-3 line-clamp-3 text-sm leading-relaxed">
                    {collection.description}
                  </p>
                ) : null}

                <div className="text-muted mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs">
                  {socials.map(([key, value]) => (
                    <a
                      key={key}
                      className="hover:text-ink underline-offset-2 hover:underline"
                      href={value}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      {socialLabel(key)}
                    </a>
                  ))}
                  {collection.deployer ? (
                    <span>Deployer {shortAddress(collection.deployer)}</span>
                  ) : null}
                </div>
              </div>
            </div>

            <dl className="border-line mt-6 grid grid-cols-2 gap-4 border-t pt-5 sm:grid-cols-4">
              <Metric label="Minted" value={collection.totalSupply ?? '—'} />
              <Metric label="Max supply" value={collection.maxSupply ?? '—'} />
              <Metric label="Stages" value={String(drop.stages.length)} />
              <Metric label="Platform" value={drop.platform} />
            </dl>
          </div>

          <aside className="card flex flex-col p-6">
            <h2 className="text-sm font-semibold">Next actions</h2>
            <p className="text-muted mt-2 text-sm leading-relaxed">
              This page is the read-only resolver slice. Wallet quotes, simulation, and execution
              arrive in Phase 3.
            </p>

            <div className="mt-5 grid gap-2">
              <button className="btn btn-primary" type="button" disabled>
                Mint now — Phase 3
              </button>
              <button className="btn btn-secondary" type="button" disabled>
                Schedule — Phase 4
              </button>
              <Link className="btn btn-ghost" href="/connect">
                Connect a wallet
              </Link>
            </div>

            <div className="border-line text-muted mt-6 border-t pt-4 text-xs leading-relaxed">
              <p>
                Resolver input: <span className="font-mono">{data.input}</span>
              </p>
              <p className="mt-2">
                Served from cache: {data.cached ? 'yes' : 'no'} · capability: {data.capability}
              </p>
            </div>
          </aside>
        </section>

        <section className="card mt-6 p-6 sm:p-8">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Stages</h2>
            <span className="text-muted text-xs">
              {drop.stages.length === 0 ? 'No stages detected' : `${drop.stages.length} normalized`}
            </span>
          </div>

          {drop.stages.length === 0 ? (
            <div className="border-line text-muted mt-4 rounded-lg border border-dashed p-5 text-sm">
              This contract did not expose a public mint, allowlist, or gated stage. It may use a
              custom mint function or a platform API that is not available yet.
            </div>
          ) : (
            <>
              <ol className="mt-4">
                {drop.stages.map((stage) => (
                  <StageRow key={stage.id} stage={stage} />
                ))}
              </ol>
              <EligibilityPanel dropId={drop.id} />
            </>
          )}
        </section>
      </div>
    </main>
  );
}

function StageRow({ stage }: { stage: StageView }) {
  return (
    <li className="border-line flex items-start justify-between gap-4 border-t py-4 first:border-t-0 first:pt-0">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{stage.label}</span>
          <span className={`pill px-2 py-0.5 text-[11px] ${statusClass(stage.status)}`}>
            {stage.status}
          </span>
          <span className="text-muted text-[11px] uppercase">{stage.type}</span>
        </div>
        <p className="text-muted mt-1 text-xs">{stageMeta(stage)}</p>
        {stage.status === 'upcoming' && stage.startTime ? (
          <p className="text-brand mt-2 text-xs font-semibold">
            Opens in <Countdown targetSeconds={stage.startTime} />
          </p>
        ) : null}
      </div>

      <div className="shrink-0 text-right">
        <p className="text-sm font-semibold">{formatPrice(stage)}</p>
        {stage.maxPerWallet ? (
          <p className="text-muted mt-1 text-xs">max {stage.maxPerWallet}</p>
        ) : null}
      </div>
    </li>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted text-[11px] tracking-wide uppercase">{label}</dt>
      <dd className="mt-1 truncate text-sm font-semibold capitalize">{value}</dd>
    </div>
  );
}

const STATUS_CLASSES: Record<StageStatus, string> = {
  live: 'bg-success/15 text-success',
  upcoming: 'bg-brand/15 text-brand',
  ended: 'bg-surface-muted text-muted',
  unknown: 'bg-warning/15 text-warning',
};

function statusClass(status: StageStatus): string {
  return STATUS_CLASSES[status];
}

function capabilityClass(capability: CollectionResponse['capability']): string {
  switch (capability) {
    case 'verified':
      return 'bg-success/15 text-success';
    case 'best-effort':
      return 'bg-warning/15 text-warning';
    default:
      return 'bg-danger/15 text-danger';
  }
}

function capabilityLabel(capability: CollectionResponse['capability']): string {
  switch (capability) {
    case 'verified':
      return 'Verified data';
    case 'best-effort':
      return 'Best-effort data';
    default:
      return 'Experimental data';
  }
}

function formatPrice(stage: StageView): string {
  try {
    const value = BigInt(stage.priceWei || '0');
    if (value === 0n) return 'FREE';

    const amount = formatUnits(value, stage.currency.decimals ?? 18);
    const trimmed = amount.includes('.') ? amount.replace(/\.?0+$/, '') : amount;
    return `${trimmed} ${stage.currency.symbol}`;
  } catch {
    return `${stage.priceWei} wei`;
  }
}

function stageMeta(stage: StageView): string {
  const parts: string[] = [];

  if (stage.startTime) parts.push(`opens ${formatTime(stage.startTime)}`);
  if (stage.endTime) parts.push(`closes ${formatTime(stage.endTime)}`);
  if (stage.supply) parts.push(`supply ${stage.supply}`);
  if (parts.length === 0) parts.push('No on-chain window');

  return parts.join(' · ');
}

function formatTime(unixSeconds: number): string {
  return `${new Date(unixSeconds * 1_000).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  })} UTC`;
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function socialLabel(key: string): string {
  switch (key) {
    case 'website':
      return 'Website';
    case 'twitter':
      return 'X';
    case 'discord':
      return 'Discord';
    case 'telegram':
      return 'Telegram';
    default:
      return key;
  }
}
