import { makeDrop, makeStage, nativeCurrency } from '../normalize';
import type {
  AdapterContext,
  MintAdapter,
  MintBuildArgs,
  NormalizedDrop,
  PreparedMint,
  ResolvedCollection,
  TargetHint,
} from '../types';
import { probeGenericDrop } from '../generic/probe';
import { GenericAdapter } from '../generic/adapter';

import { fetchScatterInviteLists, isScatterPublicList } from './eligibility';

const DEFAULT_SCATTER_API_URL = 'https://api.scatter.art/v1';

interface ScatterPayload {
  name?: string;
  title?: string;
  description?: string;
  image?: string;
  image_url?: string;
  banner?: string;
  contract?: string;
  contract_address?: string;
  address?: string;
  chain?: string;
  platform?: string;
  slug?: string;
  mint_start?: string | number;
  mint_end?: string | number;
  start_time?: string | number;
  end_time?: string | number;
  price?: string | number;
  price_wei?: string | number;
  max_supply?: string | number;
  total_supply?: string | number;
  stages?: Array<{
    label?: string;
    type?: string;
    start_time?: string | number;
    end_time?: string | number;
    price_wei?: string | number;
    price?: string | number;
    max_per_wallet?: number;
  }>;
}

function isAddress(value: unknown): value is `0x${string}` {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asChain(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const aliases: Record<string, string> = {
    eth: 'ethereum',
    ethereum: 'ethereum',
    mainnet: 'ethereum',
    base: 'base',
    polygon: 'polygon',
    matic: 'polygon',
    pol: 'polygon',
    arbitrum: 'arbitrum',
    arb: 'arbitrum',
    optimism: 'optimism',
    op: 'optimism',
    zora: 'zora',
    bsc: 'bsc',
    bnb: 'bsc',
    avalanche: 'avalanche',
    avax: 'avalanche',
    bera: 'bera',
    berachain: 'bera',
    ink: 'ink',
  };
  return aliases[value.toLowerCase()] ?? undefined;
}

function unixDate(value: string | number | undefined): Date | undefined {
  if (value === undefined) return undefined;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  const millis = numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  return new Date(millis);
}

function wei(value: string | number | undefined): string {
  if (value === undefined) return '0';
  try {
    return BigInt(typeof value === 'number' ? Math.trunc(value) : value).toString();
  } catch {
    return '0';
  }
}

export class ScatterAdapter implements MintAdapter {
  readonly platform = 'scatter' as const;
  readonly capability = 'best-effort' as const;

  supports(hint: TargetHint): boolean {
    return Boolean(hint.slug) && hint.platform === 'scatter';
  }

  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null> {
    if (!hint.slug || ctx.features?.scatter === false) return null;

    const base = ctx.scatter?.apiUrl ?? DEFAULT_SCATTER_API_URL;
    const candidates = [`${base.replace(/\/$/, '')}/collection/${encodeURIComponent(hint.slug)}`];

    for (const url of candidates) {
      const response = await ctx.fetch(url, { headers: { Accept: 'application/json' } });
      if (!response.ok) continue;
      const payload = (await response.json().catch(() => null)) as ScatterPayload | null;
      if (!payload) continue;

      const address = payload.contract ?? payload.contract_address ?? payload.address;
      if (!isAddress(address)) continue;
      const chain = asChain(payload.chain) ?? hint.chain ?? 'ethereum';

      return {
        chain,
        contract: address,
        slug: payload.slug ?? hint.slug,
        platform: 'scatter',
        name: payload.name ?? payload.title ?? `Scatter ${hint.slug}`,
        ...(asString(payload.description) ? { description: asString(payload.description) } : {}),
        ...(asString(payload.image ?? payload.image_url)
          ? { image: asString(payload.image ?? payload.image_url) }
          : {}),
        ...(asString(payload.banner) ? { banner: asString(payload.banner) } : {}),
        verified: false,
        ...(payload.max_supply !== undefined ? { maxSupply: String(payload.max_supply) } : {}),
        ...(payload.total_supply !== undefined
          ? { totalSupply: String(payload.total_supply) }
          : {}),
        socials: {},
        capability: 'best-effort',
        raw: payload,
      };
    }
    return null;
  }

  async fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop> {
    const raw = collection.raw as ScatterPayload | undefined;
    const currency = nativeCurrency(collection.chain);

    if (raw?.stages?.length) {
      const stages = raw.stages.map((stage, index) =>
        makeStage({
          index,
          type:
            stage.type?.toLowerCase() === 'allowlist'
              ? 'allowlist'
              : stage.type?.toLowerCase() === 'signed'
                ? 'signed'
                : 'public',
          label: stage.label ?? `Stage ${index + 1}`,
          startTime: unixDate(stage.start_time),
          endTime: unixDate(stage.end_time),
          priceWei: wei(stage.price_wei ?? stage.price),
          currency,
          ...(stage.max_per_wallet ? { maxPerWallet: stage.max_per_wallet } : {}),
          raw: stage,
        }),
      );
      return makeDrop({
        platform: 'scatter',
        platformRef: collection.slug,
        stages,
        capability: 'best-effort',
        raw,
      });
    }

    const apiUrl = ctx.scatter?.apiUrl ?? DEFAULT_SCATTER_API_URL;
    const lists = collection.slug
      ? await fetchScatterInviteLists({ fetch: ctx.fetch, apiUrl, slug: collection.slug })
      : [];

    if (lists.length > 0) {
      const stages = lists.map((list, index) =>
        makeStage({
          index,
          type: isScatterPublicList(list) ? 'public' : 'allowlist',
          label: list.name,
          ...(list.startTime ? { startTime: list.startTime } : {}),
          ...(list.endTime ? { endTime: list.endTime } : {}),
          priceWei: list.priceWei,
          currency: {
            symbol: list.currencySymbol,
            ...(list.currencyAddress ? { address: list.currencyAddress } : {}),
            decimals: list.priceDecimals,
          },
          ...(list.walletLimit !== undefined ? { maxPerWallet: list.walletLimit } : {}),
          raw: list.raw,
        }),
      );
      return makeDrop({
        platform: 'scatter',
        platformRef: collection.slug,
        stages,
        capability: 'best-effort',
        raw,
      });
    }

    const stages = raw
      ? [
          makeStage({
            index: 0,
            type: 'public',
            label: 'Public',
            startTime: unixDate(raw.mint_start ?? raw.start_time),
            endTime: unixDate(raw.mint_end ?? raw.end_time),
            priceWei: wei(raw.price_wei ?? raw.price),
            currency,
            raw,
          }),
        ]
      : [];

    return makeDrop({
      platform: 'scatter',
      platformRef: collection.slug,
      stages,
      capability: 'best-effort',
      raw,
    });
  }

  async buildMint(args: MintBuildArgs): Promise<PreparedMint> {
    if (!Number.isInteger(args.quantity) || args.quantity < 1) {
      throw new Error('Mint quantity must be a positive integer');
    }

    const candidates = [
      args.session?.raw,
      args.stage.raw,
      args.drop.raw,
      args.collection.raw as unknown,
    ];
    for (const candidate of candidates) {
      const payload = findTransactionPayload(candidate);
      if (payload) {
        const value = payload.value
          ? BigInt(payload.value)
          : BigInt(args.stage.priceWei) * BigInt(args.quantity);
        return {
          chainId: chainId(args.collection.chain),
          to: payload.to,
          data: payload.data,
          value,
          ...(payload.approval ? { approval: payload.approval } : {}),
          description: `scatter ${args.stage.label} × ${args.quantity}`,
        };
      }
    }

    const probe = await probeGenericDrop(
      args.ctx.getReader(args.collection.chain),
      args.collection.contract,
    );
    if (!probe.signature)
      throw new Error(
        'No verified Scatter mint transaction or contract mint function is available',
      );

    const prepared = await new GenericAdapter().buildMint({
      ...args,
      drop: { ...args.drop, raw: probe },
    });
    return { ...prepared, description: `scatter ${prepared.description}` };
  }
}

interface ScatterTransactionPayload {
  to: `0x${string}`;
  data: `0x${string}`;
  value?: string;
  approval?: PreparedMint['approval'];
}

function findTransactionPayload(value: unknown): ScatterTransactionPayload | undefined {
  const seen = new Set<unknown>();
  const queue: unknown[] = [value];
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);
    const record = current as Record<string, unknown>;
    const to =
      typeof record.to === 'string' && /^0x[0-9a-fA-F]{40}$/.test(record.to)
        ? (record.to.toLowerCase() as `0x${string}`)
        : undefined;
    const data =
      typeof record.data === 'string' && /^0x[0-9a-fA-F]*$/.test(record.data)
        ? (record.data as `0x${string}`)
        : undefined;
    if (to && data) {
      const approvalRecord =
        record.approval && typeof record.approval === 'object'
          ? (record.approval as Record<string, unknown>)
          : undefined;
      const approval =
        approvalRecord &&
        typeof approvalRecord.token === 'string' &&
        typeof approvalRecord.spender === 'string'
          ? {
              token: approvalRecord.token.toLowerCase() as `0x${string}`,
              spender: approvalRecord.spender.toLowerCase() as `0x${string}`,
              amount: BigInt(String(approvalRecord.amount ?? '0')),
            }
          : undefined;
      return {
        to,
        data,
        ...(typeof record.value === 'string' || typeof record.value === 'number'
          ? { value: String(record.value) }
          : {}),
        ...(approval ? { approval } : {}),
      };
    }
    for (const key of ['transaction', 'mint', 'prepared', 'payload']) {
      if (record[key]) queue.push(record[key]);
    }
  }
  return undefined;
}

function chainId(chain: string): number {
  const ids: Record<string, number> = {
    ethereum: 1,
    base: 8453,
    polygon: 137,
    arbitrum: 42161,
    optimism: 10,
    zora: 7777777,
    bsc: 56,
    avalanche: 43114,
    bera: 80094,
    ink: 57073,
    robinhood: 4663,
  };
  return ids[chain] ?? 1;
}
