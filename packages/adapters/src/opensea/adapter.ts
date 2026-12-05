import type {
  AdapterContext,
  MintAdapter,
  NormalizedDrop,
  ResolvedCollection,
  Socials,
  TargetHint,
} from '../types';
import { GenericAdapter } from '../generic/adapter';
import { SeadropAdapter } from '../seadrop/adapter';
import {
  OpenSeaClient,
  normalizeOpenSeaChain,
  type OpenSeaCollectionPayload,
  type OpenSeaLookup,
} from './client';

const CONTRACT_RE = /^0x[0-9a-fA-F]{40}$/;

export class OpenSeaAdapter implements MintAdapter {
  readonly platform = 'opensea' as const;
  readonly capability = 'best-effort' as const;

  constructor(private readonly client?: OpenSeaClient) {}

  supports(hint: TargetHint): boolean {
    return hint.platform === 'opensea' || Boolean(hint.slug && hint.platform === undefined);
  }

  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null> {
    const lookup = await this.lookup(hint, ctx);
    if (!lookup) return null;

    const payload = lookup.payload;
    const contract =
      hint.contract ?? payload.contracts?.find((item) => CONTRACT_RE.test(item.address))?.address;
    if (!contract || !CONTRACT_RE.test(contract)) return null;

    const chain =
      hint.chain ??
      normalizeOpenSeaChain(payload.contracts?.find((item) => item.address === contract)?.chain) ??
      normalizeOpenSeaChain(payload.contracts?.[0]?.chain) ??
      'ethereum';

    return {
      chain,
      contract: contract.toLowerCase() as `0x${string}`,
      platform: 'opensea',
      ...((payload.collection ?? hint.slug) ? { slug: payload.collection ?? hint.slug } : {}),
      name: payload.name ?? 'Untitled collection',
      ...(payload.description ? { description: payload.description } : {}),
      ...(payload.image_url ? { image: payload.image_url } : {}),
      ...(payload.banner_image_url ? { banner: payload.banner_image_url } : {}),
      verified: payload.safelist_status === 'verified',
      ...(payload.total_supply !== undefined ? { totalSupply: String(payload.total_supply) } : {}),
      socials: socialsFor(payload),
      ...(payload.owner ? { deployer: payload.owner } : {}),
      capability: lookup.source === 'api' ? 'best-effort' : 'experimental',
      raw: { source: lookup.source, payload },
    };
  }

  async fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop> {
    const hint: TargetHint = {
      input: collection.contract,
      chain: collection.chain,
      contract: collection.contract,
      platform: 'seadrop',
    };

    const seadrop = new SeadropAdapter();
    const seadropCollection = await seadrop.resolve(hint, ctx).catch(() => null);
    if (seadropCollection) {
      const drop = await seadrop.fetchDrop(seadropCollection, ctx);
      return {
        ...drop,
        raw: { source: 'seadrop', seaDrop: seadropCollection.raw },
      };
    }

    const generic = new GenericAdapter();
    const genericCollection = (await generic.resolve(hint, ctx).catch(() => null)) ?? {
      ...collection,
      platform: 'generic' as const,
    };
    const drop = await generic.fetchDrop(genericCollection, ctx);

    return {
      ...drop,
      capability: drop.capability === 'verified' ? 'best-effort' : drop.capability,
      raw: { source: 'generic', probe: drop.raw },
    };
  }

  private async lookup(hint: TargetHint, ctx: AdapterContext): Promise<OpenSeaLookup | null> {
    const client =
      this.client ??
      new OpenSeaClient({
        apiUrl: ctx.opensea?.apiUrl ?? 'https://api.opensea.io/api/v2',
        ...(ctx.opensea?.apiKey ? { apiKey: ctx.opensea.apiKey } : {}),
        fetch: ctx.fetch,
        ...(ctx.cache ? { cache: ctx.cache } : {}),
      });

    if (hint.slug) return client.getCollectionBySlug(hint.slug);
    if (hint.contract) {
      return client.getCollectionByContract(hint.chain ?? 'ethereum', hint.contract);
    }
    return client.resolveUrl(hint.input);
  }
}

function socialsFor(payload: OpenSeaCollectionPayload): Socials {
  return {
    ...((payload.project_url ?? payload.external_url)
      ? { website: payload.project_url ?? payload.external_url }
      : {}),
    ...(payload.twitter_username
      ? { twitter: `https://x.com/${payload.twitter_username.replace(/^@/, '')}` }
      : {}),
    ...(payload.discord_url ? { discord: payload.discord_url } : {}),
    ...(payload.telegram_url ? { telegram: payload.telegram_url } : {}),
  };
}
