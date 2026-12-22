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
import { SiOpensea } from 'react-icons/si';
import { LuArrowLeft, LuGlobe } from 'react-icons/lu';
import { AppHeader } from '@/components/app-header';
import type { CollectionResponse } from '@/lib/collections';
import { formatCompactAmount } from '@/lib/prices';
import { getDropForRef, ServerApiError } from '@/lib/server-collections';
import { MintActions } from '@/components/mint-actions';
import { PriceValue } from '@/components/price-value';
import { StageTimeline } from '@/components/stage-timeline';
import { AppShell, EmptyState, Note, StatStrip, Window } from '@/components/ui';
import { notFound } from 'next/navigation';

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
    if (cause instanceof ServerApiError && (cause.status === 404 || cause.code === 'NOT_FOUND')) {
      notFound();
    }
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
          <Window title="Lookup result" meta="ERROR" tone="error" className="page-enter mt-6">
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
  const showDataQuality = data.capability === 'verified' || data.degraded;
  const hasLiveStage = drop.stages.some((stage) => stage.status === 'live');
  const hasUpcomingStage = drop.stages.some((stage) => stage.status === 'upcoming');
  const initialMintTab = hasUpcomingStage && !hasLiveStage ? 'schedule' : 'now';
  const openseaUrl = collection.slug
    ? `https://opensea.io/collection/${encodeURIComponent(collection.slug)}`
    : `https://opensea.io/assets/${openseaChainSlug(collection.chain)}/${collection.contract}`;
  const floor = collection.floorPrice;
  const floorLabel = floor ? formatCompactAmount(floor.amount, floor.symbol) : undefined;
  const floorDetail = floor
    ? floor.confidence === 'verified'
      ? 'Lowest active listing on OpenSea.'
      : 'Floor reported by OpenSea.'
    : undefined;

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
            {showDataQuality ? (
              <span className={`badge ${capabilityBadgeClass(data.capability)}`}>
                {capabilityLabel(data.capability)}
              </span>
            ) : null}
          </div>
        </div>

        {data.degraded ? (
          <Note tone="warning" className="mt-5">
            <strong>Some details are best effort.</strong> Mintiny could not confirm every stage
            directly from the collection, so some prices or times may be estimates. Double-check the
            price and timing before you mint.
          </Note>
        ) : null}

        <section className="mt-5 grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="contents lg:order-1 lg:grid lg:min-w-0 lg:gap-6">
            <Window
              as="article"
              title="Collection"
              meta={`${collection.chain} · ${collection.platform}`}
              className="page-enter order-1"
            >
              <div className="flex flex-col gap-5 sm:flex-row">
                <div className="flex w-32 shrink-0 flex-col gap-3">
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

                  <div className="flex flex-col gap-2 text-xs text-[var(--text-muted)]">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <a
                        className="text-link social-link"
                        href={openseaUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        aria-label="View this collection on OpenSea"
                        title="View on OpenSea"
                      >
                        <SiOpensea aria-hidden="true" />
                      </a>
                      {socials.map(([key, value]) => (
                        <a
                          key={key}
                          className="text-link social-link"
                          href={value}
                          target="_blank"
                          rel="noreferrer noopener"
                          aria-label={socialLabel(key)}
                          title={socialLabel(key)}
                        >
                          <SocialIcon kind={key} />
                        </a>
                      ))}
                    </div>
                    {collection.deployer ? (
                      <span
                        className="font-mono text-[10.5px] leading-snug"
                        title={collection.deployer}
                      >
                        Creator {shortAddress(collection.deployer)}
                      </span>
                    ) : null}
                  </div>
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
                    <p
                      className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]"
                      title={collection.description}
                    >
                      {collection.description}
                    </p>
                  ) : null}
                </div>
              </div>

              <StatStrip
                className="mt-6"
                items={[
                  { label: 'Minted', value: collection.totalSupply ?? '—' },
                  { label: 'Max supply', value: collection.maxSupply ?? '—' },
                  { label: 'Stages', value: String(drop.stages.length) },
                  {
                    label: 'Floor',
                    value: floor ? (
                      <PriceValue
                        symbol={floor.symbol}
                        amount={floor.amount}
                        label={floorLabel}
                        detail={floorDetail}
                      />
                    ) : (
                      '—'
                    ),
                  },
                ]}
              />
            </Window>

            <Window
              title="Stage timeline"
              meta={
                drop.stages.length === 0
                  ? 'No stages detected'
                  : `${drop.stages.length} stage${drop.stages.length === 1 ? '' : 's'} · ${hasLiveStage ? 'LIVE NOW' : hasUpcomingStage ? 'UPCOMING' : 'CLOSED'}`
              }
              className="page-enter order-3 lg:order-2"
            >
              {drop.stages.length === 0 ? (
                <EmptyState title="No public stages found">
                  Mintiny could not find a public mint, allowlist, or gated stage for this
                  collection. It may use a custom mint setup or a platform Mintiny does not support
                  yet.
                </EmptyState>
              ) : (
                <StageTimeline dropId={drop.id} stages={drop.stages} />
              )}
            </Window>
          </div>

          <Window
            as="aside"
            title="Mint desk"
            meta="QUOTE · MINT · SCHEDULE"
            className="page-enter order-2 min-w-0"
          >
            <MintActions
              collectionChain={collection.chain}
              stages={drop.stages}
              initialTab={initialMintTab}
            />
          </Window>
        </section>
      </AppShell>
    </main>
  );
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

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function openseaChainSlug(chain: string): string {
  switch (chain.toLowerCase()) {
    case 'polygon':
      return 'matic';
    default:
      return encodeURIComponent(chain.toLowerCase());
  }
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
