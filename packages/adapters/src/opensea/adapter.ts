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
  type OpenSeaDropPayload,
  type OpenSeaLookup,
} from './client';
import { mapOpenSeaDrop } from './drop';

const CONTRACT_RE = /^0x[0-9a-fA-F]{40}$/;

export class OpenSeaAdapter implements MintAdapter {
  readonly platform = 'opensea' as const;
  readonly capability = 'best-effort' as const;

  constructor(
    private readonly client?: OpenSeaClient,
    private readonly seadrop: MintAdapter = new SeadropAdapter(),
    private readonly generic: MintAdapter = new GenericAdapter(),
  ) {}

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
    const client = this.clientFor(ctx);

    // Prefer the OS2/Drops timeline when the collection has a slug. A missing
    // drop (404) or rejected key (401) returns null and falls through to the
    // on-chain SeaDrop/generic probes.
    if (collection.slug) {
      const payload = await client.getDropBySlug(collection.slug).catch(() => null);
      if (payload && dropMatchesCollection(payload, collection) && payload.stages?.length) {
        return mapOpenSeaDrop(payload, collection.chain);
      }

      ctx.logger?.debug?.('OpenSea drop timeline unavailable; using on-chain fallback', {
        slug: collection.slug,
        found: Boolean(payload),
        stages: payload?.stages?.length ?? 0,
      });
    }

    const hint: TargetHint = {
      input: collection.contract,
      chain: collection.chain,
      contract: collection.contract,
      platform: 'seadrop',
    };

    const seadropCollection = await this.seadrop.resolve(hint, ctx).catch(() => null);
    if (seadropCollection) {
      const drop = await this.seadrop.fetchDrop(seadropCollection, ctx);
      return {
        ...drop,
        raw: { source: 'seadrop', seaDrop: seadropCollection.raw },
      };
    }

    const genericCollection = (await this.generic.resolve(hint, ctx).catch(() => null)) ?? {
      ...collection,
      platform: 'generic' as const,
    };
    const drop = await this.generic.fetchDrop(genericCollection, ctx);

    return {
      ...drop,
      capability: drop.capability === 'verified' ? 'best-effort' : drop.capability,
      raw: { source: 'generic', probe: drop.raw },
    };
  }

  private clientFor(ctx: AdapterContext): OpenSeaClient {
    return (
      this.client ??
      new OpenSeaClient({
        apiUrl: ctx.opensea?.apiUrl ?? 'https://api.opensea.io/api/v2',
        ...(ctx.opensea?.apiKey ? { apiKey: ctx.opensea.apiKey } : {}),
        fetch: ctx.fetch,
        ...(ctx.cache ? { cache: ctx.cache } : {}),
      })
    );
  }

  private async lookup(hint: TargetHint, ctx: AdapterContext): Promise<OpenSeaLookup | null> {
    const client = this.clientFor(ctx);

    if (hint.slug) return client.getCollectionBySlug(hint.slug);
    if (hint.contract) {
      return client.getCollectionByContract(hint.chain ?? 'ethereum', hint.contract);
    }
    return client.resolveUrl(hint.input);
  }
}

function dropMatchesCollection(
  payload: OpenSeaDropPayload,
  collection: ResolvedCollection,
): boolean {
  const address = payload.contract_address;
  if (!address) return true;
  return address.toLowerCase() === collection.contract.toLowerCase();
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
