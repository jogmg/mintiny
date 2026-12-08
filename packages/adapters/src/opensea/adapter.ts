import type {
  AdapterContext,
  MintAdapter,
  MintBuildArgs,
  MintExplanation,
  NormalizedDrop,
  PreparedMint,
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

  async buildMint(args: MintBuildArgs): Promise<PreparedMint> {
    if (!Number.isInteger(args.quantity) || args.quantity < 1) {
      throw new Error('Mint quantity must be a positive integer');
    }

    const source = (
      args.drop.raw as { source?: string; probe?: unknown; seaDrop?: unknown } | undefined
    )?.source;
    if (source === 'seadrop' && this.seadrop.buildMint) {
      return this.seadrop.buildMint({
        ...args,
        collection: { ...args.collection, platform: 'seadrop' },
      });
    }

    if (source === 'generic' && this.generic.buildMint) {
      const probe = (args.drop.raw as { probe?: unknown }).probe;
      return this.generic.buildMint({
        ...args,
        drop: { ...args.drop, raw: probe },
        collection: { ...args.collection, platform: 'generic' },
      });
    }

    // The OS2 timeline is display metadata. If it is also a SeaDrop or generic
    // contract, resolve and delegate to the verified on-chain builder.
    if (this.seadrop.buildMint) {
      const hint: TargetHint = {
        input: args.collection.contract,
        chain: args.collection.chain,
        contract: args.collection.contract,
        platform: 'seadrop',
      };
      const resolved = await this.seadrop.resolve(hint, args.ctx).catch(() => null);
      if (resolved) {
        const drop = await this.seadrop.fetchDrop(resolved, args.ctx);
        return this.seadrop.buildMint({
          ...args,
          collection: resolved,
          drop,
        });
      }
    }

    if (this.generic.buildMint) {
      const hint: TargetHint = {
        input: args.collection.contract,
        chain: args.collection.chain,
        contract: args.collection.contract,
        platform: 'generic',
      };
      const resolved = await this.generic.resolve(hint, args.ctx).catch(() => null);
      if (resolved) {
        const drop = await this.generic.fetchDrop(resolved, args.ctx);
        return this.generic.buildMint({ ...args, collection: resolved, drop });
      }
    }

    throw new Error('OpenSea mint is not available for this contract');
  }

  explainError(error: unknown): MintExplanation {
    const text = error instanceof Error ? error.message : String(error);
    if (/insufficient funds/i.test(text)) {
      return {
        code: 'INSUFFICIENT_FUNDS',
        message: 'The wallet does not have enough native currency for this mint.',
        retryable: false,
      };
    }
    return {
      code: 'SIMULATION_REVERTED',
      message: text || 'The OpenSea mint transaction would revert.',
      retryable: false,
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
