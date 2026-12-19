import type { Metadata } from 'next';
import Link from 'next/link';
import { cache } from 'react';
import {
  FaDiscord,
  FaFacebookF,
  FaInstagram,
  FaLinkedinIn,
  FaTelegram,
  FaXTwitter,
  FaYoutube,
} from 'react-icons/fa6';
import { LuArrowLeft, LuGlobe } from 'react-icons/lu';
import { formatUnits } from 'viem';
import { AppHeader } from '@/components/app-header';
import type { CollectionResponse, StageStatus, StageView } from '@/lib/collections';
import { getDropForRef } from '@/lib/server-collections';
import { Countdown } from '@/components/countdown';
import { EligibilityPanel } from '@/components/eligibility-panel';
import { MintActions } from '@/components/mint-actions';
import { AppShell, EmptyState, Note, StatStrip, Window } from '@/components/ui';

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
      description: 'This drop could not be loaded.',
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
    error = cause instanceof Error ? cause.message : 'We could not load this drop.';
  }

  if (!data) {
    return (
      <main className="min-h-screen">
        <AppHeader />
        <AppShell narrow>
          <Link className="back-link" href="/app">
            <LuArrowLeft aria-hidden="true" /> Resolve another drop
          </Link>
          <div className="mt-5">
            <p className="eyebrow text-brand">Drop lookup</p>
            <h1 className="page-title mt-2">This drop could not be loaded</h1>
          </div>
          <Window title="Lookup result" meta="ERROR" className="page-enter mt-6">
            <Note tone="warning">{error ?? 'The collection was not found.'}</Note>
            <p className="body-copy mt-4 text-sm">
              Check that the link or contract address is correct. If you are using a contract
              address, include its chain, for example <code className="mono-chip">0x… on base</code>
              .
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link className="btn btn-primary" href="/app">
                Resolve another drop
              </Link>
              <Link className="btn btn-secondary" href="/">
                Back to home
              </Link>
            </div>
          </Window>
        </AppShell>
      </main>
    );
  }

  const { collection, drop } = data;
  const socials = Object.entries(collection.socials).filter((entry): entry is [string, string] =>
    Boolean(entry[1]),
  );
  const hasLiveStage = drop.stages.some((stage) => stage.status === 'live');
  const hasUpcomingStage = drop.stages.some((stage) => stage.status === 'upcoming');
  const initialMintTab = hasUpcomingStage && !hasLiveStage ? 'schedule' : 'now';

  return (
    <main className="min-h-screen">
      <AppHeader />

      <AppShell>
        <div className="page-enter flex flex-wrap items-center justify-between gap-3">
          <Link className="back-link" href="/app">
            <LuArrowLeft aria-hidden="true" /> Resolve another drop
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              className="btn btn-secondary btn-sm"
              href={`/app/share/drop/${encodeURIComponent(ref)}`}
            >
              Public share card
            </Link>
            <span className={`badge ${capabilityBadgeClass(data.capability)}`}>
              {capabilityLabel(data.capability)}
            </span>
          </div>
        </div>

        {data.degraded ? (
          <Note tone="warning" className="mt-5">
            <strong>Some details are best effort.</strong> Mintiny could not confirm every stage
            directly from the collection, so some prices or times may be estimates. Double-check the
            price and timing before you mint.
          </Note>
        ) : null}

        <section className="mt-5 grid items-start gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <Window
            as="article"
            title="Collection"
            meta={`${collection.chain} · ${collection.platform}`}
            className="page-enter"
          >
            <div className="flex flex-col gap-5 sm:flex-row">
              <div className="grid h-32 w-32 shrink-0 place-items-center overflow-hidden border-2 border-[var(--border)] bg-[var(--surface-muted)] shadow-[3px_3px_0_var(--shadow)]">
                {collection.image ? (
                  <img
                    src={collection.image}
                    alt={`${collection.name} artwork`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="font-mono text-2xl font-bold">
                    {collection.name.slice(0, 2)}
                  </span>
                )}
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="m-0 text-[clamp(24px,3vw,34px)] leading-[1.05] font-bold tracking-[-0.035em]">
                    {collection.name}
                  </h1>
                  {collection.verified ? (
                    <span className="badge badge-success">Verified</span>
                  ) : null}
                </div>

                <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] capitalize text-[var(--text-muted)]">
                  <span>{collection.chain}</span>
                  <span aria-hidden="true">·</span>
                  <span>{collection.platform}</span>
                  <span aria-hidden="true">·</span>
                  <span className="mono-chip normal-case" title={collection.contract}>
                    {shortAddress(collection.contract)}
                  </span>
                </p>

                {collection.description ? (
                  <p className="clamp-3 mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
                    {collection.description}
                  </p>
                ) : null}

                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--text-muted)]">
                  {socials.map(([key, value]) => (
                    <a
                      key={key}
                      className="text-link social-link text-xs"
                      href={value}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      <SocialIcon kind={key} />
                      {socialLabel(key)}
                    </a>
                  ))}
                  {collection.deployer ? (
                    <span className="font-mono text-[10.5px]">
                      Contract creator {shortAddress(collection.deployer)}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            <StatStrip
              className="mt-6"
              items={[
                { label: 'Minted', value: collection.totalSupply ?? '—' },
                { label: 'Max supply', value: collection.maxSupply ?? '—' },
                { label: 'Stages', value: String(drop.stages.length) },
                {
                  label: 'Platform',
                  value: <span className="capitalize">{drop.platform}</span>,
                },
              ]}
            />
          </Window>

          <Window
            as="aside"
            title="Mint desk"
            meta="QUOTE · MINT · SCHEDULE"
            className="page-enter"
          >
            <MintActions
              collectionChain={collection.chain}
              stages={drop.stages}
              initialTab={initialMintTab}
            />

            <div className="mt-6 border-t-2 border-dashed border-[var(--border-soft)] pt-4 font-mono text-[10.5px] leading-relaxed text-[var(--text-muted)]">
              <p className="m-0 break-all">
                <span className="data-label text-muted">Looked up</span>
                <br />
                {data.input}
              </p>
              <p className="mt-2 mb-0">
                {data.cached ? 'Recent lookup' : 'Fresh lookup'} ·{' '}
                {capabilityLabel(data.capability)}
              </p>
            </div>
          </Window>
        </section>

        <Window
          title="Stage timeline"
          meta={
            drop.stages.length === 0
              ? 'No stages detected'
              : `${drop.stages.length} stage${drop.stages.length === 1 ? '' : 's'} · ${hasLiveStage ? 'LIVE NOW' : hasUpcomingStage ? 'UPCOMING' : 'CLOSED'}`
          }
          className="page-enter mt-6"
        >
          {drop.stages.length === 0 ? (
            <EmptyState title="No public stages found">
              Mintiny could not find a public mint, allowlist, or gated stage for this collection.
              It may use a custom mint setup or a platform Mintiny does not support yet.
            </EmptyState>
          ) : (
            <>
              <ol className="m-0 list-none p-0">
                {drop.stages.map((stage) => (
                  <StageRow key={stage.id} stage={stage} />
                ))}
              </ol>
              <EligibilityPanel dropId={drop.id} />
            </>
          )}
        </Window>
      </AppShell>
    </main>
  );
}

function StageRow({ stage }: { stage: StageView }) {
  return (
    <li className="data-row">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="data-row-title">{stage.label}</span>
          <span className={`badge ${stageBadgeClass(stage.status)}`}>{stage.status}</span>
          <span className="badge badge-muted">{stage.type}</span>
        </div>
        <p className="m-0 mt-1 font-mono text-[10.5px] leading-relaxed text-[var(--text-muted)]">
          {stageMeta(stage)}
        </p>
        {stage.status === 'upcoming' && stage.startTime ? (
          <p className="status-line mt-2 text-brand">
            Opens in <Countdown targetSeconds={stage.startTime} />
          </p>
        ) : null}
      </div>

      <div className="shrink-0 text-right">
        <p className="tabular m-0 text-sm font-bold">{formatPrice(stage)}</p>
        {stage.maxPerWallet ? (
          <p className="m-0 mt-1 font-mono text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
            Max {stage.maxPerWallet} per wallet
          </p>
        ) : null}
      </div>
    </li>
  );
}

function stageBadgeClass(status: StageStatus): string {
  switch (status) {
    case 'live':
      return 'badge-live';
    case 'upcoming':
      return 'badge-upcoming';
    case 'ended':
      return 'badge-muted';
    default:
      return 'badge-warning';
  }
}

function capabilityBadgeClass(capability: CollectionResponse['capability']): string {
  switch (capability) {
    case 'verified':
      return 'badge-success';
    case 'best-effort':
      return 'badge-warning';
    default:
      return 'badge-danger';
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
    return 'Price unavailable';
  }
}

function stageMeta(stage: StageView): string {
  const parts: string[] = [];

  if (stage.startTime) parts.push(`opens ${formatTime(stage.startTime)}`);
  if (stage.endTime) parts.push(`closes ${formatTime(stage.endTime)}`);
  if (stage.supply) parts.push(`supply ${stage.supply}`);
  if (parts.length === 0) parts.push('No published time window');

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
    case 'linkedin':
      return 'LinkedIn';
    case 'facebook':
      return 'Facebook';
    case 'instagram':
      return 'Instagram';
    case 'youtube':
      return 'YouTube';
    default:
      return key;
  }
}

function SocialIcon({ kind }: { kind: string }) {
  switch (kind) {
    case 'twitter':
      return <FaXTwitter aria-hidden="true" />;
    case 'discord':
      return <FaDiscord aria-hidden="true" />;
    case 'telegram':
      return <FaTelegram aria-hidden="true" />;
    case 'linkedin':
      return <FaLinkedinIn aria-hidden="true" />;
    case 'facebook':
      return <FaFacebookF aria-hidden="true" />;
    case 'instagram':
      return <FaInstagram aria-hidden="true" />;
    case 'youtube':
      return <FaYoutube aria-hidden="true" />;
    default:
      return <LuGlobe aria-hidden="true" />;
  }
}
