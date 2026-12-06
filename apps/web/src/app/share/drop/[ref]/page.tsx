import type { Metadata } from 'next';
import { formatUnits } from 'viem';
import type { CollectionResponse } from '@/lib/collections';
import { getDropForRef } from '@/lib/server-collections';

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
      <main className="grid min-h-screen place-items-center px-6">
        <div className="card max-w-md p-8 text-center">
          <h1 className="text-xl font-bold">Drop unavailable</h1>
          <p className="text-muted mt-2 text-sm">This collection could not be resolved.</p>
        </div>
      </main>
    );
  }

  const liveStage =
    data.drop.stages.find((stage) => stage.status === 'live') ??
    data.drop.stages.find((stage) => stage.status === 'upcoming') ??
    data.drop.stages[0];

  return (
    <main className="grid min-h-screen place-items-center px-6 py-12">
      <article className="card w-full max-w-xl overflow-hidden">
        {data.collection.image ? (
          <img className="aspect-[2/1] w-full object-cover" src={data.collection.image} alt="" />
        ) : null}
        <div className="p-6 sm:p-8">
          <p className="text-brand text-xs font-semibold uppercase">Mintiny Drop</p>
          <h1 className="mt-2 text-2xl font-bold">{data.collection.name}</h1>
          <p className="text-muted mt-1 text-sm">
            {data.collection.chain} · {data.collection.platform}
          </p>

          {liveStage ? (
            <div className="border-line mt-6 grid grid-cols-2 gap-4 border-t pt-5">
              <div>
                <p className="text-muted text-xs">Stage</p>
                <p className="mt-1 font-semibold">{liveStage.label}</p>
              </div>
              <div>
                <p className="text-muted text-xs">Price</p>
                <p className="mt-1 font-semibold">
                  {formatSharePrice(
                    liveStage.priceWei,
                    liveStage.currency.decimals,
                    liveStage.currency.symbol,
                  )}
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </article>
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
