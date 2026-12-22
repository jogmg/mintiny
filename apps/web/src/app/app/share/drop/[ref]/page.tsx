import type { Metadata } from 'next';
import Link from 'next/link';
import { LuArrowRight } from 'react-icons/lu';
import { formatUnits } from 'viem';
import type { CollectionResponse } from '@/lib/collections';
import { getDropForRef } from '@/lib/server-collections';
import { PriceValue } from '@/components/price-value';
import { isPositiveWei } from '@/lib/prices';
import { ShareCardActions } from '@/components/share-card-actions';
import { EmptyState, StatStrip } from '@/components/ui';

interface PageProps {
  params: Promise<{ ref: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { ref } = await params;
  try {
    const data = await getDropForRef(ref);
    return {
      title: `${data.collection.name} · Mintiny`,
      description: `${data.collection.name} on ${data.collection.chain} — ${data.drop.stages.length} normalized stages`,
      openGraph: {
        title: data.collection.name,
        description: `${data.drop.stages.length} stages · ${data.collection.chain}`,
        ...(data.collection.image
          ? { images: [{ url: data.collection.image, alt: data.collection.name }] }
          : {}),
      },
      twitter: { card: 'summary_large_image', title: data.collection.name },
    };
  } catch {
    return { title: 'Mintiny drop', description: 'NFT drop details by Mintiny' };
  }
}

export default async function PublicShareCard({ params }: PageProps) {
  const { ref } = await params;
  let data: CollectionResponse | null = null;
  try {
    data = await getDropForRef(ref);
  } catch {
    data = null;
  }

  if (!data) {
    return (
      <main className="grid min-h-screen place-items-center px-4 py-10">
        <div className="window page-enter w-full max-w-md">
          <div className="window-bar">
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
            <span className="window-bar-title">Mintiny drop card</span>
            <span className="window-bar-meta">UNAVAILABLE</span>
          </div>
          <div className="window-body">
            <EmptyState
              title="Drop unavailable"
              action={
                <Link className="btn btn-primary" href="/">
                  Open Mintiny
                </Link>
              }
            >
              This collection could not be resolved.
            </EmptyState>
          </div>
        </div>
      </main>
    );
  }

  const liveStage =
    data.drop.stages.find((stage) => stage.status === 'live') ??
    data.drop.stages.find((stage) => stage.status === 'upcoming') ??
    data.drop.stages[0];

  const stageLabel =
    liveStage?.status === 'live'
      ? 'Live stage'
      : liveStage?.status === 'upcoming'
        ? 'Next stage'
        : 'Stage';

  const stagePrice = liveStage
    ? formatSharePrice(liveStage.priceWei, liveStage.currency.decimals, liveStage.currency.symbol)
    : null;
  const stagePriceHasUsd = liveStage ? isPositiveWei(liveStage.priceWei) : false;

  const fileSlug =
    data.collection.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'drop';

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10 sm:py-14">
      <div id="share-card" className="w-full max-w-[592px] bg-[var(--bg)] p-2">
        <article className="window page-enter w-full overflow-hidden">
          <div className="window-bar">
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
            <span className="window-bar-title">Mintiny drop card</span>
            <span className="window-bar-meta">{data.collection.chain.toUpperCase()}</span>
          </div>

          {data.collection.image ? (
            <div className="border-b-2 border-[var(--border)] bg-[var(--surface-muted)]">
              <img
                className="aspect-[2/1] w-full object-cover"
                src={data.collection.image}
                alt=""
              />
            </div>
          ) : null}

          <div className="window-body">
            <div className="flex flex-wrap items-center gap-2">
              <span className="badge badge-brand">Mintiny drop</span>
              {data.collection.verified ? (
                <span className="badge badge-success">Verified</span>
              ) : null}
            </div>

            <h1 className="section-title mt-3 text-[clamp(26px,4vw,38px)]">
              {data.collection.name}
            </h1>
            <p className="m-0 mt-2 font-mono text-[11px] tracking-[0.04em] text-[var(--text-muted)] uppercase">
              {data.collection.chain} · {data.collection.platform}
            </p>

            {data.collection.description ? (
              <p className="clamp-3 mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
                {data.collection.description}
              </p>
            ) : null}

            {liveStage ? (
              <StatStrip
                className="mt-6"
                items={[
                  { label: stageLabel, value: liveStage.label },
                  {
                    label: 'Price',
                    value:
                      stagePriceHasUsd && stagePrice ? (
                        <PriceValue
                          wei={liveStage.priceWei}
                          decimals={liveStage.currency.decimals}
                          symbol={liveStage.currency.symbol}
                          label={stagePrice}
                          detail="Mint price for this stage."
                        />
                      ) : (
                        stagePrice
                      ),
                  },
                  ...(liveStage.maxPerWallet
                    ? [{ label: 'Max per wallet', value: String(liveStage.maxPerWallet) }]
                    : []),
                ]}
              />
            ) : null}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t-2 border-dashed border-[var(--border-soft)] pt-4">
              <p className="m-0 font-mono text-[10px] leading-relaxed text-[var(--text-muted)]">
                Shared from Mintiny · one mint engine, every surface.
              </p>
              <ShareCardActions cardId="share-card" fileName={`mintiny-${fileSlug}-card.png`}>
                <Link
                  className="btn btn-primary btn-sm"
                  href={`/app/drop/${encodeURIComponent(ref)}`}
                >
                  Open mint desk <LuArrowRight className="inline-icon" aria-hidden="true" />
                </Link>
              </ShareCardActions>
            </div>
          </div>
        </article>
      </div>
    </main>
  );
}

function formatSharePrice(priceWei: string, decimals: number, symbol: string): string {
  try {
    const amount = formatUnits(BigInt(priceWei), decimals);
    return amount === '0' ? 'Free' : `${amount.replace(/\.?0+$/, '')} ${symbol}`;
  } catch {
    return 'Unknown';
  }
}
